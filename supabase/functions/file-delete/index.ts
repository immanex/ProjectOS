import { authorizeUser, getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getFilesServiceClient, removeFileObject } from "../_shared/files.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.fileId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHORIZED" }, 401);
  const { data: operationId, error: requestError } = await authorized.client.rpc("request_file_cleanup", {
    p_file_id: body.fileId,
  });
  if (requestError || !isUuid(operationId)) return jsonResponse(request, { error: "FILE_DELETE_NOT_AUTHORIZED_OR_NOT_FOUND" }, 403);

  try {
    const service = getFilesServiceClient();
    const { data: operation, error } = await service.from("file_cleanup_operations")
      .select("id, status, storage_path")
      .eq("id", operationId)
      .maybeSingle();
    if (error || !operation) return jsonResponse(request, { error: "FILE_CLEANUP_UNAVAILABLE" }, 500);
    if (operation.status === "succeeded") return jsonResponse(request, { deleted: true, cleanupPending: false });
    const removed = await removeFileObject(service, operation.storage_path);
    const { error: recordError } = await service.rpc("record_file_cleanup_result", {
      p_operation_id: operationId,
      p_success: removed.success,
      p_safe_error_code: removed.code,
    });
    if (recordError) return jsonResponse(request, { deleted: true, cleanupPending: true, operationId }, 202);
    return jsonResponse(request, { deleted: true, cleanupPending: !removed.success, operationId: removed.success ? undefined : operationId });
  } catch {
    return jsonResponse(request, { deleted: true, cleanupPending: true, operationId }, 202);
  }
});
