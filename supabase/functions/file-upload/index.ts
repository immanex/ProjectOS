import { authorizeUser, getCorsHeaders, jsonResponse, optionsResponse, isUuid } from "../_shared/ai.ts";
import { authorizeActiveProject, getFilesServiceClient, removeFileObject } from "../_shared/files.ts";
import { configuredFileLimit, MAX_FILE_BYTES, sanitizeFileName, verifyFileBytes } from "../_shared/file-validation.ts";

const BODY_OVERHEAD_BYTES = 64 * 1024;

async function readBoundedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES + BODY_OVERHEAD_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);

  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/iu.test(contentType)) return jsonResponse(request, { error: "INVALID_UPLOAD" }, 400);
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_FILE_BYTES + BODY_OVERHEAD_BYTES) return jsonResponse(request, { error: "FILE_TOO_LARGE" }, 413);
  const caller = await authorizeUser(request);
  if (!caller) return jsonResponse(request, { error: "UNAUTHORIZED" }, 401);

  const authorized = await (async () => {
    try {
      const bodyBytes = await readBoundedBody(request);
      if (!bodyBytes) return { response: jsonResponse(request, { error: "FILE_TOO_LARGE" }, 413) };
      const form = await new Response(bodyBytes, { headers: { "content-type": contentType } }).formData();
      const projectId = form.get("projectId");
      const file = form.get("file");
      if (!isUuid(projectId) || !(file instanceof File)) {
        return { response: jsonResponse(request, { error: "INVALID_UPLOAD" }, 400) };
      }
      const projectAccess = await authorizeActiveProject(request, projectId, caller);
      if (!projectAccess) return { response: jsonResponse(request, { error: "FORBIDDEN" }, 403) };
      const limit = configuredFileLimit(Deno.env.get("FILE_UPLOAD_MAX_BYTES"));
      const originalName = sanitizeFileName(file.name);
      if (!originalName || file.size < 1 || file.size > limit) {
        return { response: jsonResponse(request, { error: "FILE_SIZE_OR_NAME_INVALID" }, 400) };
      }
      const { error: rateError } = await caller.client.rpc("consume_file_upload_rate_limit");
      if (rateError) {
        return { response: jsonResponse(request, { error: rateError.code === "P0001" ? "UPLOAD_RATE_LIMITED" : "UPLOAD_UNAVAILABLE" }, rateError.code === "P0001" ? 429 : 503) };
      }
      const fileBytes = new Uint8Array(await file.arrayBuffer());
      const verifiedMime = verifyFileBytes(fileBytes, originalName);
      if (!verifiedMime) return { response: jsonResponse(request, { error: "UNSUPPORTED_OR_INVALID_FILE" }, 415) };

      const storagePath = `${projectAccess.project.workspace_id}/${projectId}/${crypto.randomUUID()}`;
      const service = getFilesServiceClient();
      const { error: uploadError } = await service.storage.from("project-files").upload(storagePath, fileBytes, {
        contentType: verifiedMime,
        upsert: false,
      });
      if (uploadError) {
        const removed = await removeFileObject(service, storagePath);
        if (!removed.success) {
          await service.rpc("queue_file_cleanup_after_failed_upload", {
            p_actor_id: projectAccess.user.id,
            p_project_id: projectId,
            p_workspace_id: projectAccess.project.workspace_id,
            p_storage_path: storagePath,
          });
        }
        return { response: jsonResponse(request, { error: "FILE_UPLOAD_FAILED" }, 502) };
      }

      const { data, error: metadataError } = await service.from("files").insert({
        project_id: projectId,
        workspace_id: projectAccess.project.workspace_id,
        uploader_id: projectAccess.user.id,
        original_name: originalName,
        storage_path: storagePath,
        size_bytes: fileBytes.byteLength,
        verified_mime_type: verifiedMime,
      }).select("id").single();
      if (metadataError || !data) {
        const { data: cleanupId, error: queueError } = await service.rpc("queue_file_cleanup_after_failed_upload", {
          p_actor_id: projectAccess.user.id,
          p_project_id: projectId,
          p_workspace_id: projectAccess.project.workspace_id,
          p_storage_path: storagePath,
        });
        if (!queueError && isUuid(cleanupId)) {
          const removed = await removeFileObject(service, storagePath);
          const { error: resultError } = await service.rpc("record_file_cleanup_result", {
            p_operation_id: cleanupId,
            p_success: removed.success,
            p_safe_error_code: removed.code,
          });
          return { response: jsonResponse(request, {
            error: "FILE_RECORD_FAILED",
            cleanupPending: !removed.success || Boolean(resultError),
          }, 500) };
        }

        const { data: existingFile, error: lookupError } = await service.from("files").select("id")
          .eq("storage_path", storagePath).maybeSingle();
        if (!lookupError && existingFile) return { response: jsonResponse(request, { fileId: existingFile.id }) };
        const removed = await removeFileObject(service, storagePath);
        return { response: jsonResponse(request, {
          error: "FILE_RECORD_FAILED",
          cleanupPending: Boolean(lookupError) || !removed.success,
        }, 500) };
      }
      return { response: jsonResponse(request, { fileId: data.id }) };
    } catch {
      return { response: jsonResponse(request, { error: "FILE_UPLOAD_FAILED" }, 500) };
    }
  })();
  return authorized.response;
});
