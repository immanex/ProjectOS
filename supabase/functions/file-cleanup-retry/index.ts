import { authorizeUser, getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getFilesServiceClient, removeFileObject } from "../_shared/files.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.operationId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHORIZED" }, 401);

  try {
    const service = getFilesServiceClient();
    const { data: operation, error } = await service.from("file_cleanup_operations")
      .select("id, project_id, workspace_id, requested_by, status, storage_path")
      .eq("id", body.operationId)
      .maybeSingle();
    if (error || !operation || operation.status === "succeeded") {
      return jsonResponse(request, { error: "CLEANUP_NOT_FOUND" }, 404);
    }
    const { data: existingProject, error: serviceProjectError } = await service.from("projects")
      .select("id, workspace_id")
      .eq("id", operation.project_id)
      .maybeSingle();
    if (serviceProjectError || (existingProject && existingProject.workspace_id !== operation.workspace_id)) {
      return jsonResponse(request, { error: "CLEANUP_AUTHORIZATION_UNAVAILABLE" }, 503);
    }
    const { data: membership, error: membershipError } = await authorized.client.from("workspace_members")
      .select("role")
      .eq("workspace_id", operation.workspace_id)
      .eq("user_id", authorized.user.id)
      .maybeSingle();
    if (membershipError || !membership) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
    const canRetry = operation.requested_by === authorized.user.id
      || membership.role === "owner" || membership.role === "admin";
    if (!canRetry) return jsonResponse(request, { error: "FORBIDDEN" }, 403);

    const removed = await removeFileObject(service, operation.storage_path);
    const { error: recordError } = await service.rpc("record_file_cleanup_result", {
      p_operation_id: operation.id,
      p_success: removed.success,
      p_safe_error_code: removed.code,
    });
    if (recordError) return jsonResponse(request, { deleted: true, cleanupPending: true, operationId: operation.id }, 202);
    return jsonResponse(request, { deleted: true, cleanupPending: !removed.success, operationId: removed.success ? undefined : operation.id });
  } catch {
    return jsonResponse(request, { error: "CLEANUP_RETRY_FAILED" }, 500);
  }
});
