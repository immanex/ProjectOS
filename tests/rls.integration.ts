import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? process.env.TEST_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.TEST_SUPABASE_SECRET_KEY ?? process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceRoleKey) {
  throw new Error(
    "Set TEST_SUPABASE_URL and either TEST_SUPABASE_PUBLISHABLE_KEY or TEST_SUPABASE_ANON_KEY, " +
    "and either TEST_SUPABASE_SECRET_KEY or TEST_SUPABASE_SERVICE_ROLE_KEY to run local RLS tests."
  );
}

const hostname = new URL(url).hostname;
if (hostname !== "127.0.0.1" && hostname !== "localhost") {
  throw new Error("RLS tests refuse non-local Supabase URLs. Use an isolated local Supabase stack.");
}

type ProjectRecord = { id: string; workspace_id: string };

function extractProject(data: unknown): ProjectRecord {
  const candidate = Array.isArray(data) ? data[0] : data;
  if (!candidate || typeof candidate !== "object" || !("id" in candidate) || !("workspace_id" in candidate)) {
    throw new Error("create_project returned an unexpected result.");
  }
  return candidate as ProjectRecord;
}

describe("ProjectOS RLS with authenticated local JWTs", () => {
  const createdUserIds: string[] = [];
  let admin: SupabaseClient;
  let alice: SupabaseClient;
  let bob: SupabaseClient;
  let employee: SupabaseClient | undefined;
  let rateClient: SupabaseClient;
  let aliceId: string;
  let bobId: string;
  let rateProjectId: string;
  let aliceWorkspaceId: string;
  let bobWorkspaceId: string;
  let privateProjectId: string;
  let bobProjectId: string;
  let bobMessageId: string;

  async function createAuthenticatedTestUser(label: string) {
    const email = `projectos-${label}-${randomUUID()}@example.test`;
    const password = `Local-${randomUUID()}-Aa1!`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: `Test ${label}` },
    });
    if (createError || !created.user) throw createError ?? new Error("Test user creation failed.");
    createdUserIds.push(created.user.id);

    const client = createClient(url!, anonKey!, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data: login, error: loginError } = await client.auth.signInWithPassword({ email, password });
    if (loginError || !login.session?.access_token) throw loginError ?? new Error("Test login did not return an access token.");
    return { client, userId: created.user.id };
  }

  async function createProject(client: SupabaseClient, workspaceId: string, name: string, visibility: string) {
    const { data, error } = await client.rpc("create_project", {
      p_workspace_id: workspaceId,
      p_name: name,
      p_visibility: visibility,
    });
    if (error) throw error;
    return extractProject(data);
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceRoleKey!, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const aliceAuth = await createAuthenticatedTestUser("alice");
    const bobAuth = await createAuthenticatedTestUser("bob");
    const rateAuth = await createAuthenticatedTestUser("rate");
    alice = aliceAuth.client;
    aliceId = aliceAuth.userId;
    bob = bobAuth.client;
    bobId = bobAuth.userId;
    rateClient = rateAuth.client;

    const { data: aliceWorkspace, error: aliceWorkspaceError } = await alice
      .from("workspaces").select("id").order("created_at").limit(1).single();
    if (aliceWorkspaceError) throw aliceWorkspaceError;
    aliceWorkspaceId = aliceWorkspace.id;
    const { data: bobWorkspace, error: bobWorkspaceError } = await bob
      .from("workspaces").select("id").order("created_at").limit(1).single();
    if (bobWorkspaceError) throw bobWorkspaceError;
    bobWorkspaceId = bobWorkspace.id;

    const privateProject = await createProject(alice, aliceWorkspaceId, "Private RLS fixture", "private");
    privateProjectId = privateProject.id;
    const bobProject = await createProject(bob, bobWorkspaceId, "Bob RLS fixture", "workspace-visible");
    bobProjectId = bobProject.id;

    const { data: rateWorkspace, error: rateWorkspaceError } = await rateClient
      .from("workspaces").select("id").order("created_at").limit(1).single();
    if (rateWorkspaceError) throw rateWorkspaceError;
    const rateProject = await createProject(rateClient, rateWorkspace.id, "Rate limit fixture", "workspace-visible");
    rateProjectId = rateProject.id;

    const { data: message, error: messageError } = await bob
      .from("messages").insert({ project_id: bobProjectId, body: "Fixture from Bob" }).select("id").single();
    if (messageError) throw messageError;
    bobMessageId = message.id;
  }, 60_000);

  afterAll(async () => {
    await alice?.auth.signOut();
    await bob?.auth.signOut();
    await employee?.auth.signOut();
    await rateClient?.auth.signOut();
    for (const userId of createdUserIds) {
      await admin.auth.admin.deleteUser(userId);
    }
  }, 60_000);

  it("isolates workspace reads and rejects cross-workspace and identity-spoofed writes", async () => {
    const { data: workspace, error: workspaceError } = await alice
      .from("workspaces").select("id").eq("id", bobWorkspaceId).maybeSingle();
    expect(workspaceError).toBeNull();
    expect(workspace).toBeNull();

    const { data: project, error: projectError } = await alice
      .from("projects").select("id").eq("id", bobProjectId).maybeSingle();
    expect(projectError).toBeNull();
    expect(project).toBeNull();

    const { data: projectMembers, error: membersError } = await alice
      .from("project_members").select("user_id").eq("project_id", bobProjectId);
    expect(membersError).toBeNull();
    expect(projectMembers).toEqual([]);

    const crossWorkspaceWrite = await alice
      .from("messages").insert({ project_id: bobProjectId, body: "Should be rejected" });
    expect(crossWorkspaceWrite.error).not.toBeNull();

    const crossWorkspaceUpdate = await alice
      .from("projects").update({ name: "Should not change" }).eq("id", bobProjectId);
    expect(crossWorkspaceUpdate.error).toBeNull();
    const { data: unchangedProject, error: unchangedError } = await bob
      .from("projects").select("name").eq("id", bobProjectId).single();
    expect(unchangedError).toBeNull();
    expect(unchangedProject?.name).toBe("Bob RLS fixture");

    const crossWorkspaceDelete = await alice
      .from("messages").delete().eq("id", bobMessageId);
    expect(crossWorkspaceDelete.error).not.toBeNull();

    const spoofedSender = await alice
      .from("messages").insert({ project_id: privateProjectId, sender_id: bobId, body: "Spoofed actor" });
    expect(spoofedSender.error).not.toBeNull();
    expect(aliceId).not.toBe(bobId);
  });

  it("keeps personal integration resources private until an explicit project grant and revokes access immediately", async () => {
    const employeeAuth = await createAuthenticatedTestUser("resource-employee");
    employee = employeeAuth.client;
    const { error: membershipError } = await admin.from("workspace_members").insert({
      workspace_id: aliceWorkspaceId,
      user_id: employeeAuth.userId,
      role: "member",
    });
    expect(membershipError).toBeNull();

    const memberStateHash = randomUUID().replaceAll("-", "").repeat(2);
    expect((await employee.rpc("create_notion_oauth_state", {
      p_workspace_id: aliceWorkspaceId,
      p_state_hash: memberStateHash,
    })).error).toBeNull();
    expect((await employee.rpc("consume_notion_oauth_state", { p_state_hash: memberStateHash })).error).toBeNull();
    const memberConnection = await employee.rpc("store_notion_connection", {
      p_workspace_id: aliceWorkspaceId,
      p_provider_account_id: `member-personal-${randomUUID()}`,
      p_account_name: "Member personal workspace",
      p_ciphertext: `\\x${"ab".repeat(32)}`,
      p_nonce: `\\x${"cd".repeat(12)}`,
      p_authentication_tag: `\\x${"ef".repeat(16)}`,
      p_key_version: "v1",
      p_expires_at: null,
    });
    expect(memberConnection.error).toBeNull();
    const memberOwnedConnection = await employee.from("integration_connections")
      .select("id, owner_user_id, connection_scope").eq("id", memberConnection.data as string).single();
    expect(memberOwnedConnection.data).toEqual({
      id: memberConnection.data,
      owner_user_id: employeeAuth.userId,
      connection_scope: "personal",
    });

    const project = await createProject(alice, aliceWorkspaceId, "Knowledge grant fixture", "workspace-visible");
    const connectionId = randomUUID();
    const { data: connection, error: connectionError } = await admin
      .from("integration_connections")
      .insert({
        id: connectionId,
        workspace_id: aliceWorkspaceId,
        provider: "notion",
        provider_account_id: `resource-test-${randomUUID()}`,
        account_name: "Private resource fixture",
        status: "connected",
        connected_by: aliceId,
        owner_user_id: aliceId,
        connection_scope: "personal",
        connected_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    expect(connectionError).toBeNull();
    expect(connection?.id).toBe(connectionId);

    const { data: actionMapping, error: actionMappingError } = await admin.from("project_integrations").insert({
      project_id: project.id,
      workspace_id: aliceWorkspaceId,
      connection_id: connectionId,
      external_source_id: `action-data-source-${randomUUID()}`,
      field_mapping: {
        title: "Name",
        status: "Status",
        priority: "Priority",
        sync_marker: "ProjectOS Action ID",
      },
      status: "connected",
    }).select("id").single();
    expect(actionMappingError).toBeNull();

    const actionKey = randomUUID();
    const actionInput = { title: "Confirmed action fixture", status: "todo", priority: "medium" };
    const memberPlan = await employee.rpc("plan_notion_task_action", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_project_integration_id: actionMapping!.id,
      p_idempotency_key: randomUUID(),
      p_input: actionInput,
    });
    expect(memberPlan.error).not.toBeNull();

    const invalidDatePlan = await alice.rpc("plan_notion_task_action", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_project_integration_id: actionMapping!.id,
      p_idempotency_key: randomUUID(),
      p_input: { ...actionInput, deadline: "2026-02-31" },
    });
    expect(invalidDatePlan.error).not.toBeNull();

    const actionPlan = await alice.rpc("plan_notion_task_action", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_project_integration_id: actionMapping!.id,
      p_idempotency_key: actionKey,
      p_input: actionInput,
    });
    expect(actionPlan.error).toBeNull();
    const repeatedActionPlan = await alice.rpc("plan_notion_task_action", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_project_integration_id: actionMapping!.id,
      p_idempotency_key: actionKey,
      p_input: actionInput,
    });
    expect(repeatedActionPlan.error).toBeNull();
    expect((repeatedActionPlan.data as { action_id: string }).action_id)
      .toBe((actionPlan.data as { action_id: string }).action_id);
    const actionId = (actionPlan.data as { action_id: string }).action_id;

    const beforeConfirmation = await alice.rpc("begin_notion_task_action", { p_action_id: actionId });
    expect(beforeConfirmation.error).not.toBeNull();
    expect((await alice.rpc("confirm_notion_task_action", { p_action_id: actionId })).error).toBeNull();
    const firstBegin = await alice.rpc("begin_notion_task_action", { p_action_id: actionId });
    expect(firstBegin.error).toBeNull();
    expect(firstBegin.data).toMatchObject({ status: "executing", attempt_count: 1, newly_started: true });
    const retriedBegin = await alice.rpc("begin_notion_task_action", { p_action_id: actionId });
    expect(retriedBegin.error).toBeNull();
    expect(retriedBegin.data).toMatchObject({ status: "executing", attempt_count: 1, newly_started: false });
    expect((await admin.rpc("fail_notion_task_action", {
      p_action_id: actionId,
      p_actor_id: aliceId,
      p_safe_error_code: "notion_write_failed",
      p_reconciliation_required: false,
    })).error).toBeNull();

    const externalResourceId = randomUUID();
    const { data: registeredCount, error: registerError } = await alice.rpc("register_integration_resources", {
      p_connection_id: connectionId,
      p_resources: [{
        resource_kind: "notion_page",
        provider_resource_id: externalResourceId,
        container_resource_id: randomUUID(),
        display_name: "Executive operating plan",
        canonical_url: null,
        schema_snapshot: { properties: [{ id: "title", name: "Title", type: "title" }] },
      }],
    });
    expect(registerError).toBeNull();
    expect(registeredCount).toHaveLength(1);

    const { data: ownedResource, error: ownerReadError } = await alice
      .from("integration_resources")
      .select("id, display_name")
      .eq("connection_id", connectionId)
      .single();
    expect(ownerReadError).toBeNull();
    expect(ownedResource?.display_name).toBe("Executive operating plan");

    const { data: knowledgeDocument, error: documentSeedError } = await admin.from("knowledge_documents").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      provider_document_id: externalResourceId,
      title: "Executive operating plan",
      canonical_url: "https://www.notion.so/executive-operating-plan",
      content_revision: 1,
      content_hash: "a".repeat(64),
    }).select("id").single();
    expect(documentSeedError).toBeNull();
    const { data: knowledgeRevision, error: revisionSeedError } = await admin.from("knowledge_document_revisions").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: knowledgeDocument!.id,
      revision: 1,
      content_hash: "a".repeat(64),
    }).select("id").single();
    expect(revisionSeedError).toBeNull();
    const { data: knowledgeChunk, error: chunkSeedError } = await admin.from("knowledge_chunks").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: knowledgeDocument!.id,
      revision_id: knowledgeRevision!.id,
      ordinal: 0,
      content: "The confidential forecast expects a delayed launch.",
    }).select("id").single();
    expect(chunkSeedError).toBeNull();
    const { error: referenceSeedError } = await admin.from("knowledge_source_references").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: knowledgeDocument!.id,
      chunk_id: knowledgeChunk!.id,
      provider_document_id: externalResourceId,
      provider_block_id: "block-1",
      title: "Executive operating plan",
      canonical_url: "https://www.notion.so/executive-operating-plan",
      locator: "paragraph 1",
    });
    expect(referenceSeedError).toBeNull();

    const privateConnection = await employee
      .from("integration_connections").select("id").eq("id", connectionId);
    const privateResource = await employee
      .from("integration_resources").select("id, display_name").eq("id", ownedResource!.id);
    expect(privateConnection.error).toBeNull();
    expect(privateConnection.data).toEqual([]);
    expect(privateResource.error).toBeNull();
    expect(privateResource.data).toEqual([]);

    const personalConnectionGrant = await alice.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "project",
      p_project_id: project.id,
    });
    expect(personalConnectionGrant.error).toBeNull();
    expect((await employee.from("integration_resources").select("id").eq("id", ownedResource!.id)).data)
      .toEqual([{ id: ownedResource!.id }]);

    const { error: shareConnectionError } = await alice.rpc("set_integration_connection_scope", {
      p_connection_id: connectionId,
      p_scope: "shared",
    });
    expect(shareConnectionError).toBeNull();

    const visibleConnection = await employee
      .from("integration_connections").select("id").eq("id", connectionId);
    const stillPrivateResource = await employee
      .from("integration_resources").select("id").eq("id", ownedResource!.id);
    const sharedAdminMetadata = await alice
      .from("integration_resources").select("id").eq("id", ownedResource!.id);
    const sharedAdminContentAuthorization = await alice.rpc("authorize_integration_resource", {
      p_resource_id: ownedResource!.id,
    });
    const sharedAdminKnowledge = await alice.from("knowledge_chunks").select("id, content").eq("resource_id", ownedResource!.id);
    const sharedAdminSearch = await alice.rpc("search_knowledge_chunks", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_query: "confidential forecast",
      p_limit: 30,
    });
    expect(visibleConnection.data).toEqual([{ id: connectionId }]);
    expect(stillPrivateResource.data).toEqual([]);
    expect(sharedAdminMetadata.data).toEqual([{ id: ownedResource!.id }]);
    expect(sharedAdminContentAuthorization.data).toEqual([]);
    expect(sharedAdminKnowledge.data).toEqual([]);
    expect(sharedAdminSearch.data).toEqual([]);

    const { error: grantError } = await alice.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "project",
      p_project_id: project.id,
    });
    expect(grantError).toBeNull();

    const projectSharedResource = await employee
      .from("integration_resources").select("id, display_name").eq("id", ownedResource!.id);
    expect(projectSharedResource.error).toBeNull();
    expect(projectSharedResource.data).toEqual([{
      id: ownedResource!.id,
      display_name: "Executive operating plan",
    }]);
    const projectSharedKnowledge = await employee.from("knowledge_chunks").select("id, content").eq("resource_id", ownedResource!.id);
    expect(projectSharedKnowledge.data).toEqual([{ id: knowledgeChunk!.id, content: "The confidential forecast expects a delayed launch." }]);
    const projectSharedSearch = await employee.rpc("search_knowledge_chunks", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_query: "confidential forecast",
      p_limit: 30,
    });
    expect(projectSharedSearch.error).toBeNull();
    expect(projectSharedSearch.data).toHaveLength(1);
    expect(projectSharedSearch.data?.[0]).toMatchObject({ id: knowledgeChunk!.id });

    expect((await alice.rpc("set_integration_connection_scope", {
      p_connection_id: connectionId,
      p_scope: "personal",
    })).error).toBeNull();
    expect((await employee.from("integration_resources").select("id").eq("id", ownedResource!.id)).data).toEqual([]);
    expect((await alice.rpc("set_integration_connection_scope", {
      p_connection_id: connectionId,
      p_scope: "shared",
    })).error).toBeNull();
    expect((await employee.from("integration_resources").select("id").eq("id", ownedResource!.id)).data).toEqual([]);
    expect((await alice.from("integration_resources").select("id").eq("id", ownedResource!.id)).data).toEqual([]);
    const { data: sharedKnowledgeDocument, error: sharedDocumentError } = await admin.from("knowledge_documents").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      provider_document_id: externalResourceId,
      title: "Executive operating plan",
      canonical_url: "https://www.notion.so/executive-operating-plan",
      content_revision: 1,
      content_hash: "b".repeat(64),
    }).select("id").single();
    expect(sharedDocumentError).toBeNull();
    const { data: sharedKnowledgeRevision, error: sharedRevisionError } = await admin.from("knowledge_document_revisions").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: sharedKnowledgeDocument!.id,
      revision: 1,
      content_hash: "b".repeat(64),
    }).select("id").single();
    expect(sharedRevisionError).toBeNull();
    const { data: sharedKnowledgeChunk, error: sharedChunkError } = await admin.from("knowledge_chunks").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: sharedKnowledgeDocument!.id,
      revision_id: sharedKnowledgeRevision!.id,
      ordinal: 0,
      content: "The confidential forecast expects a delayed launch.",
    }).select("id").single();
    expect(sharedChunkError).toBeNull();
    expect((await admin.from("knowledge_source_references").insert({
      resource_id: ownedResource!.id,
      workspace_id: aliceWorkspaceId,
      document_id: sharedKnowledgeDocument!.id,
      chunk_id: sharedKnowledgeChunk!.id,
      provider_document_id: externalResourceId,
      provider_block_id: "block-2",
      title: "Executive operating plan",
      canonical_url: "https://www.notion.so/executive-operating-plan",
      locator: "paragraph 1",
    })).error).toBeNull();
    expect((await alice.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "project",
      p_project_id: project.id,
    })).error).toBeNull();
    expect((await alice.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "workspace",
      p_project_id: null,
    })).error).toBeNull();

    const unauthorizedGrant = await employee.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "workspace",
      p_project_id: null,
    });
    expect(unauthorizedGrant.error).not.toBeNull();

    const { error: revokeError } = await alice.rpc("revoke_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_project_id: project.id,
      p_audience: "project",
    });
    expect(revokeError).toBeNull();
    expect((await employee.from("knowledge_chunks").select("id").eq("resource_id", ownedResource!.id)).data)
      .toEqual([{ id: sharedKnowledgeChunk!.id }]);
    const remainingWorkspaceGrant = await admin.from("integration_resource_grants")
      .select("audience, project_id").eq("resource_id", ownedResource!.id);
    expect(remainingWorkspaceGrant.data).toEqual([{ audience: "workspace", project_id: null }]);

    const { error: revokeWorkspaceError } = await alice.rpc("revoke_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_project_id: null,
      p_audience: "workspace",
    });
    expect(revokeWorkspaceError).toBeNull();
    const revokedResource = await employee
      .from("integration_resources").select("id").eq("id", ownedResource!.id);
    expect(revokedResource.data).toEqual([]);
    expect((await employee.from("knowledge_chunks").select("id").eq("resource_id", ownedResource!.id)).data).toEqual([]);
    expect((await employee.rpc("search_knowledge_chunks", {
      p_workspace_id: aliceWorkspaceId,
      p_project_id: project.id,
      p_query: "confidential forecast",
      p_limit: 30,
    })).data).toEqual([]);

    const { error: regrantError } = await alice.rpc("grant_integration_resource_access", {
      p_resource_id: ownedResource!.id,
      p_audience: "project",
      p_project_id: project.id,
    });
    expect(regrantError).toBeNull();
    const { error: removeMemberError } = await admin.from("workspace_members")
      .delete().eq("workspace_id", aliceWorkspaceId).eq("user_id", employeeAuth.userId);
    expect(removeMemberError).toBeNull();
    const afterMembershipRevocation = await employee
      .from("integration_resources").select("id").eq("id", ownedResource!.id);
    expect(afterMembershipRevocation.data).toEqual([]);

    const crossWorkspaceResource = await bob
      .from("integration_resources").select("id").eq("id", ownedResource!.id);
    expect(crossWorkspaceResource.error).toBeNull();
    expect(crossWorkspaceResource.data).toEqual([]);
  });

  it("restricts file metadata and Storage reads, and queues authorized cleanup", async () => {
    for (let upload = 0; upload < 10; upload += 1) {
      const rateResult = await alice.rpc("consume_file_upload_rate_limit");
      expect(rateResult.error).toBeNull();
    }
    const limitedUpload = await alice.rpc("consume_file_upload_rate_limit");
    expect(limitedUpload.error?.code).toBe("P0001");

    const storagePath = `${aliceWorkspaceId}/${privateProjectId}/${randomUUID()}`;
    const orphanPath = `${aliceWorkspaceId}/${privateProjectId}/${randomUUID()}`;
    const fileBytes = new TextEncoder().encode("%PDF-1.7\nLocal file security fixture");

    const directMetadataInsert = await alice.from("files").insert({
      project_id: privateProjectId,
      workspace_id: aliceWorkspaceId,
      uploader_id: aliceId,
      original_name: "forged.pdf",
      storage_path: storagePath,
      size_bytes: fileBytes.byteLength,
      verified_mime_type: "application/pdf",
    });
    expect(directMetadataInsert.error).not.toBeNull();
    const directCleanupInsert = await alice.from("file_cleanup_operations").insert({
      project_id: privateProjectId,
      workspace_id: aliceWorkspaceId,
      storage_path: storagePath,
      requested_by: aliceId,
    });
    expect(directCleanupInsert.error).not.toBeNull();

    const directStorageUpload = await alice.storage.from("project-files").upload(orphanPath, fileBytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(directStorageUpload.error).not.toBeNull();

    const { data: orphanObject, error: orphanUploadError } = await admin.storage.from("project-files").upload(orphanPath, fileBytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(orphanUploadError).toBeNull();
    const hiddenOrphan = await alice.storage.from("project-files").download(orphanPath);
    expect(hiddenOrphan.data).toBeNull();
    expect(hiddenOrphan.error).not.toBeNull();

    const { data: storedObject, error: storedUploadError } = await admin.storage.from("project-files").upload(storagePath, fileBytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(storedUploadError).toBeNull();
    const { data: file, error: metadataError } = await admin.from("files").insert({
      project_id: privateProjectId,
      workspace_id: aliceWorkspaceId,
      uploader_id: aliceId,
      original_name: "rls-fixture.pdf",
      storage_path: storagePath,
      size_bytes: fileBytes.byteLength,
      verified_mime_type: "application/pdf",
    }).select("id").single();
    expect(metadataError).toBeNull();
    expect(file).toBeTruthy();

    const readableByOwner = await alice.storage.from("project-files").download(storagePath);
    expect(readableByOwner.error).toBeNull();
    expect(readableByOwner.data).toBeTruthy();
    const hiddenFromOtherWorkspace = await bob.storage.from("project-files").download(storagePath);
    expect(hiddenFromOtherWorkspace.data).toBeNull();
    expect(hiddenFromOtherWorkspace.error).not.toBeNull();
    const unrelatedCleanup = await bob.rpc("request_file_cleanup", { p_file_id: file!.id });
    expect(unrelatedCleanup.error).not.toBeNull();

    const cleanupRequest = await alice.rpc("request_file_cleanup", { p_file_id: file!.id });
    expect(cleanupRequest.error).toBeNull();
    expect(typeof cleanupRequest.data).toBe("string");
    const hiddenMetadata = await alice.from("files").select("id").eq("id", file!.id);
    expect(hiddenMetadata.data).toEqual([]);
    const hiddenDeletedObject = await alice.storage.from("project-files").download(storagePath);
    expect(hiddenDeletedObject.data).toBeNull();
    expect(hiddenDeletedObject.error).not.toBeNull();
    const ownCleanup = await alice.from("file_cleanup_operations").select("id, status")
      .eq("id", cleanupRequest.data).single();
    expect(ownCleanup.error).toBeNull();
    expect(ownCleanup.data?.status).toBe("queued");
    const otherUserCleanup = await bob.from("file_cleanup_operations").select("id")
      .eq("id", cleanupRequest.data);
    expect(otherUserCleanup.error).toBeNull();
    expect(otherUserCleanup.data).toEqual([]);
    const { error: removeError } = await admin.storage.from("project-files").remove([storagePath, orphanPath]);
    expect(removeError).toBeNull();
    const { error: recordError } = await admin.rpc("record_file_cleanup_result", {
      p_operation_id: cleanupRequest.data,
      p_success: true,
      p_safe_error_code: null,
    });
    expect(recordError).toBeNull();
    const completedOperation = await admin.from("file_cleanup_operations").select("status, attempt_count")
      .eq("id", cleanupRequest.data).single();
    expect(completedOperation.data).toMatchObject({ status: "succeeded", attempt_count: 0 });
    expect(orphanObject).toBeTruthy();
    expect(storedObject).toBeTruthy();
  });

  it("deletes projects atomically and retains Storage cleanup after project removal", async () => {
    const project = await createProject(alice, aliceWorkspaceId, "Project deletion fixture", "workspace-visible");
    const storagePath = `${aliceWorkspaceId}/${project.id}/${randomUUID()}`;
    const bytes = new TextEncoder().encode("%PDF-1.7\nProject deletion cleanup fixture");
    const { error: uploadError } = await admin.storage.from("project-files").upload(storagePath, bytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(uploadError).toBeNull();
    const { error: fileError } = await admin.from("files").insert({
      project_id: project.id,
      workspace_id: aliceWorkspaceId,
      uploader_id: aliceId,
      original_name: "delete-project.pdf",
      storage_path: storagePath,
      size_bytes: bytes.byteLength,
      verified_mime_type: "application/pdf",
    });
    expect(fileError).toBeNull();

    const { data: parentMessage, error: parentMessageError } = await alice.from("messages")
      .insert({ project_id: project.id, body: "Project deletion parent" }).select("id").single();
    expect(parentMessageError).toBeNull();
    const { data: childMessage, error: childMessageError } = await alice.from("messages")
      .insert({ project_id: project.id, body: "Project deletion reply", source_message_id: parentMessage!.id }).select("id").single();
    expect(childMessageError).toBeNull();
    const { data: task, error: taskError } = await alice.from("tasks")
      .insert({ project_id: project.id, title: "Project deletion task", source_message_id: parentMessage!.id }).select("id").single();
    expect(taskError).toBeNull();
    const { data: decision, error: decisionError } = await alice.from("decisions")
      .insert({ project_id: project.id, title: "Project deletion decision", rationale: "Test cleanup", source_message_id: parentMessage!.id }).select("id").single();
    expect(decisionError).toBeNull();

    const unauthorizedDelete = await bob.rpc("delete_project", { p_project_id: project.id });
    expect(unauthorizedDelete.error).not.toBeNull();
    const deleteResult = await alice.rpc("delete_project", { p_project_id: project.id });
    expect(deleteResult.error).toBeNull();
    expect(deleteResult.data).toBe(1);
    const removedProject = await alice.from("projects").select("id").eq("id", project.id).maybeSingle();
    expect(removedProject.data).toBeNull();
    const removedTask = await alice.from("tasks").select("id").eq("id", task!.id);
    const removedDecision = await alice.from("decisions").select("id").eq("id", decision!.id);
    const removedMessages = await alice.from("messages").select("id").in("id", [parentMessage!.id, childMessage!.id]);
    expect(removedTask.data).toEqual([]);
    expect(removedDecision.data).toEqual([]);
    expect(removedMessages.data).toEqual([]);

    const queuedCleanup = await alice.from("file_cleanup_operations").select("id, status")
      .eq("project_id", project.id).eq("status", "queued").single();
    expect(queuedCleanup.error).toBeNull();
    const removedObject = await alice.storage.from("project-files").download(storagePath);
    expect(removedObject.data).toBeNull();
    expect(removedObject.error).not.toBeNull();
    const { error: storageRemoveError } = await admin.storage.from("project-files").remove([storagePath]);
    expect(storageRemoveError).toBeNull();
    const { error: cleanupResultError } = await admin.rpc("record_file_cleanup_result", {
      p_operation_id: queuedCleanup.data!.id,
      p_success: true,
      p_safe_error_code: null,
    });
    expect(cleanupResultError).toBeNull();
    const completedCleanup = await admin.from("file_cleanup_operations").select("status")
      .eq("id", queuedCleanup.data!.id).single();
    expect(completedCleanup.data?.status).toBe("succeeded");
  });

  it("binds Notion OAuth state, protects credentials, and records imported and outbound task operations", async () => {
    const stateHash = randomUUID().replaceAll("-", "").repeat(2);
    const stateCreate = await alice.rpc("create_notion_oauth_state", {
      p_workspace_id: aliceWorkspaceId,
      p_state_hash: stateHash,
    });
    expect(stateCreate.error).toBeNull();

    const otherUserConsume = await bob.rpc("consume_notion_oauth_state", { p_state_hash: stateHash });
    expect(otherUserConsume.error).not.toBeNull();
    const stateConsume = await alice.rpc("consume_notion_oauth_state", { p_state_hash: stateHash });
    expect(stateConsume.error).toBeNull();
    const stateReplay = await alice.rpc("consume_notion_oauth_state", { p_state_hash: stateHash });
    expect(stateReplay.error).not.toBeNull();

    const providerWorkspaceId = `notion-${randomUUID()}`;
    const storedConnection = await alice.rpc("store_notion_connection", {
      p_workspace_id: aliceWorkspaceId,
      p_provider_account_id: providerWorkspaceId,
      p_account_name: "Local test Notion workspace",
      p_ciphertext: `\\x${"ab".repeat(32)}`,
      p_nonce: `\\x${"cd".repeat(12)}`,
      p_authentication_tag: `\\x${"ef".repeat(16)}`,
      p_key_version: "v1",
      p_expires_at: null,
    });
    expect(storedConnection.error).toBeNull();
    const connectionId = storedConnection.data as string;

    const hiddenConnection = await bob.from("integration_connections").select("id").eq("id", connectionId);
    expect(hiddenConnection.error).toBeNull();
    expect(hiddenConnection.data).toEqual([]);
    const protectedCredentials = await alice.from("integration_credentials").select("connection_id").eq("connection_id", connectionId);
    expect(protectedCredentials.error).not.toBeNull();

    const unauthorizedConnect = await bob.rpc("store_notion_connection", {
      p_workspace_id: aliceWorkspaceId,
      p_provider_account_id: providerWorkspaceId,
      p_account_name: "Unauthorized",
      p_ciphertext: `\\x${"11".repeat(32)}`,
      p_nonce: `\\x${"22".repeat(12)}`,
      p_authentication_tag: `\\x${"33".repeat(16)}`,
      p_key_version: "v1",
      p_expires_at: null,
    });
    expect(unauthorizedConnect.error).not.toBeNull();

    const fieldMapping = {
      title: "title-property",
      description: "description-property",
      status: "status-property",
      priority: "priority-property",
      deadline: "deadline-property",
      sync_marker: "marker-property",
    };
    const dataSourceId = `notion-source-${randomUUID()}`;
    const registeredSource = await alice.rpc("register_integration_resources", {
      p_connection_id: connectionId,
      p_resources: [{
        resource_kind: "notion_data_source",
        provider_resource_id: dataSourceId,
        container_resource_id: null,
        display_name: "Authorized test source",
        canonical_url: null,
        schema_snapshot: { properties: Object.keys(fieldMapping).map((name) => ({ id: `${name}-property`, name, type: "rich_text" })) },
      }],
    });
    expect(registeredSource.error).toBeNull();
    const mapped = await alice.rpc("save_notion_mapping", {
      p_project_id: privateProjectId,
      p_connection_id: connectionId,
      p_data_source_id: dataSourceId,
      p_field_mapping: fieldMapping,
    });
    expect(mapped.error).toBeNull();
    const mappingId = mapped.data as string;
    const mappedResource = await alice.from("integration_resources").select("id")
      .eq("connection_id", connectionId).eq("provider_resource_id", dataSourceId).single();
    expect(mappedResource.error).toBeNull();
    const implicitKnowledgeGrant = await alice.from("integration_resource_grants").select("id")
      .eq("resource_id", mappedResource.data!.id);
    expect(implicitKnowledgeGrant.error).toBeNull();
    expect(implicitKnowledgeGrant.data).toEqual([]);

    const unauthorizedMapping = await bob.rpc("save_notion_mapping", {
      p_project_id: privateProjectId,
      p_connection_id: connectionId,
      p_data_source_id: "forged-source",
      p_field_mapping: { title: "title-property" },
    });
    expect(unauthorizedMapping.error).not.toBeNull();

    const directExternalInsert = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Local task with a forged provider identity",
      is_external: true,
      project_integration_id: mappingId,
      external_record_id: "forged-page-id",
      sync_status: "synced",
    }).select("id, is_external, project_integration_id, external_record_id, sync_status").single();
    expect(directExternalInsert.error).toBeNull();
    expect(directExternalInsert.data).toMatchObject({
      is_external: false,
      project_integration_id: null,
      external_record_id: null,
      sync_status: null,
    });

    const unauthorizedClaim = await admin.rpc("claim_notion_operations", {
      p_actor_id: bobId,
      p_project_integration_id: mappingId,
      p_limit: 10,
    });
    expect(unauthorizedClaim.error).not.toBeNull();
    const claimedCreate = await admin.rpc("claim_notion_operations", {
      p_actor_id: aliceId,
      p_project_integration_id: mappingId,
      p_limit: 10,
    });
    expect(claimedCreate.error).toBeNull();
    const createOperation = (claimedCreate.data as { id: string; task_id: string; operation_type: string }[])
      .find((operation) => operation.task_id === directExternalInsert.data!.id && operation.operation_type === "create");
    expect(createOperation).toBeDefined();
    const createdExternalId = `notion-created-${randomUUID()}`;
    const createdResult = await admin.rpc("complete_notion_operation", {
      p_actor_id: aliceId,
      p_operation_id: createOperation!.id,
      p_status: "succeeded",
      p_external_record_id: createdExternalId,
      p_remote_modified_at: "2026-12-03T10:01:00.000Z",
    });
    expect(createdResult.error).toBeNull();
    const linkedLocalTask = await alice.from("tasks").select("id, is_external, external_record_id, sync_status")
      .eq("id", directExternalInsert.data!.id).single();
    expect(linkedLocalTask.data).toMatchObject({ is_external: true, external_record_id: createdExternalId, sync_status: "synced" });

    const externalId = `notion-page-${randomUUID()}`;
    const firstSnapshot = {
      external_record_id: createdExternalId,
      title: "Local task with a forged provider identity",
      description: null,
      status: "todo",
      priority: "medium",
      deadline: null,
      remote_modified_at: "2026-12-03T10:01:00.000Z",
    };
    const imported = await admin.rpc("apply_notion_sync_batch", {
      p_actor_id: aliceId,
      p_project_integration_id: mappingId,
      p_records: [firstSnapshot, {
        external_record_id: externalId,
        title: "Imported Notion task",
        description: "Imported body",
        status: "todo",
        priority: "medium",
        deadline: null,
        remote_modified_at: "2026-12-03T10:00:00.000Z",
      }],
      p_complete: true,
      p_confirmed_deleted_ids: [],
    });
    expect(imported.error).toBeNull();
    const importedTask = await alice.from("tasks").select("id, is_external, external_record_id, sync_status")
      .eq("project_integration_id", mappingId).eq("external_record_id", externalId).single();
    expect(importedTask.error).toBeNull();
    expect(importedTask.data).toMatchObject({ is_external: true, external_record_id: externalId, sync_status: "synced" });

    const localEdit = await alice.from("tasks").update({ title: "Locally edited imported task" })
      .eq("id", importedTask.data!.id).select("sync_status").single();
    expect(localEdit.error).toBeNull();
    expect(localEdit.data?.sync_status).toBe("pending");
    const durableUpdates = await admin.from("integration_sync_operations").select("operation_type, request_payload, status")
      .eq("task_id", importedTask.data!.id).eq("operation_type", "update");
    expect(durableUpdates.error).toBeNull();
    expect(durableUpdates.data).toHaveLength(1);
    expect(durableUpdates.data?.[0]?.request_payload).toMatchObject({ title: "Locally edited imported task" });

    const remoteConflict = await admin.rpc("apply_notion_sync_batch", {
      p_actor_id: aliceId,
      p_project_integration_id: mappingId,
      p_records: [firstSnapshot, {
        external_record_id: externalId,
        title: "Notion changed this task",
        description: "Imported body",
        status: "todo",
        priority: "medium",
        deadline: null,
        remote_modified_at: "2026-12-03T10:05:00.000Z",
      }],
      p_complete: true,
      p_confirmed_deleted_ids: [],
    });
    expect(remoteConflict.error).toBeNull();
    const conflictedTask = await alice.from("tasks").select("sync_status, remote_conflict_snapshot")
      .eq("id", importedTask.data!.id).single();
    expect(conflictedTask.data?.sync_status).toBe("conflict");
    expect(conflictedTask.data?.remote_conflict_snapshot).toMatchObject({ title: "Notion changed this task" });

    const takeNotion = await admin.rpc("resolve_notion_task_conflict", {
      p_actor_id: aliceId,
      p_task_id: importedTask.data!.id,
      p_resolution: "take_notion",
      p_remote_record: {
        external_record_id: externalId, title: "Notion changed this task", description: "Imported body",
        status: "todo", priority: "medium", deadline: null, remote_modified_at: "2026-12-03T10:05:00.000Z",
      },
    });
    expect(takeNotion.error).toBeNull();

    const newLocalEdit = await alice.from("tasks").update({ status: "in_progress" })
      .eq("id", importedTask.data!.id).select("sync_status").single();
    expect(newLocalEdit.data?.sync_status).toBe("pending");
    const secondConflict = await admin.rpc("apply_notion_sync_batch", {
      p_actor_id: aliceId,
      p_project_integration_id: mappingId,
      p_records: [firstSnapshot, {
        external_record_id: externalId,
        title: "Notion made a second change",
        description: "Imported body",
        status: "todo",
        priority: "medium",
        deadline: null,
        remote_modified_at: "2026-12-03T10:06:00.000Z",
      }],
      p_complete: true,
      p_confirmed_deleted_ids: [],
    });
    expect(secondConflict.error).toBeNull();
    const keepLocal = await admin.rpc("resolve_notion_task_conflict", {
      p_actor_id: aliceId,
      p_task_id: importedTask.data!.id,
      p_resolution: "keep_local",
      p_remote_record: {
        external_record_id: externalId, title: "Notion made a second change", description: "Imported body",
        status: "todo", priority: "medium", deadline: null, remote_modified_at: "2026-12-03T10:06:00.000Z",
      },
    });
    expect(keepLocal.error).toBeNull();
    const keptLocalTask = await alice.from("tasks").select("title, status, sync_status")
      .eq("id", importedTask.data!.id).single();
    expect(keptLocalTask.data).toMatchObject({ title: "Notion changed this task", status: "in_progress", sync_status: "pending" });

    const confirmedDelete = await admin.rpc("apply_notion_sync_batch", {
      p_actor_id: aliceId,
      p_project_integration_id: mappingId,
      p_records: [firstSnapshot],
      p_complete: true,
      p_confirmed_deleted_ids: [externalId],
    });
    expect(confirmedDelete.error).toBeNull();
    const deletedExternally = await alice.from("tasks").select("id, sync_status")
      .eq("id", importedTask.data!.id).single();
    expect(deletedExternally.error).toBeNull();
    expect(deletedExternally.data?.sync_status).toBe("deleted_externally");

    const disconnected = await alice.rpc("disconnect_notion_connection", { p_connection_id: connectionId });
    expect(disconnected.error).toBeNull();
    const retainedTask = await alice.from("tasks").select("is_external, external_record_id, sync_status")
      .eq("id", importedTask.data!.id).maybeSingle();
    expect(retainedTask.error).toBeNull();
    expect(retainedTask.data).toBeNull();
    const preservedTask = await admin.from("tasks")
      .select("is_external, external_record_id, sync_status, last_synced_snapshot, remote_conflict_snapshot")
      .eq("id", importedTask.data!.id).single();
    expect(preservedTask.error).toBeNull();
    expect(preservedTask.data).toMatchObject({
      is_external: true,
      external_record_id: externalId,
      sync_status: "disconnected",
      last_synced_snapshot: null,
      remote_conflict_snapshot: null,
    });
    const retainedOutbox = await admin.from("integration_sync_operations").select("id")
      .eq("project_integration_id", mappingId);
    expect(retainedOutbox.error).toBeNull();
    expect(retainedOutbox.data).toEqual([]);
  });

  it("requires explicit private-project membership for workspace admins and validates task references", async () => {
    const { data: bobUser, error: bobUserError } = await bob.auth.getUser();
    if (bobUserError || !bobUser.user?.email) throw bobUserError ?? new Error("Bob's test email is unavailable.");
    const { data: invitation, error: inviteError } = await alice.rpc("create_workspace_invitation", {
      p_workspace_id: aliceWorkspaceId,
      p_email: bobUser.user.email,
    });
    if (inviteError) throw inviteError;
    const inviteRow = Array.isArray(invitation) ? invitation[0] : invitation;
    if (!inviteRow || typeof inviteRow !== "object" || !("invitation_token" in inviteRow)) {
      throw new Error("Invitation RPC returned no token.");
    }
    const invitationToken = inviteRow.invitation_token as string;

    const { data: mismatchedInvite, error: mismatchInviteError } = await alice.rpc("create_workspace_invitation", {
      p_workspace_id: aliceWorkspaceId,
      p_email: "not-bob@example.test",
    });
    if (mismatchInviteError) throw mismatchInviteError;
    const mismatchRow = Array.isArray(mismatchedInvite) ? mismatchedInvite[0] : mismatchedInvite;
    if (!mismatchRow || typeof mismatchRow !== "object" || !("invitation_token" in mismatchRow)) {
      throw new Error("Mismatched invitation RPC returned no token.");
    }
    const mismatchAcceptance = await bob.rpc("accept_workspace_invitation", {
      p_token: mismatchRow.invitation_token as string,
    });
    expect(mismatchAcceptance.error).not.toBeNull();

    const { error: acceptError } = await bob.rpc("accept_workspace_invitation", { p_token: invitationToken });
    expect(acceptError).toBeNull();
    const { error: replayError } = await bob.rpc("accept_workspace_invitation", { p_token: invitationToken });
    expect(replayError).not.toBeNull();

    const { error: promoteError } = await alice.rpc("change_workspace_member_role", {
      p_workspace_id: aliceWorkspaceId,
      p_target_user_id: bobId,
      p_role: "admin",
    });
    expect(promoteError).toBeNull();

    const { data: hiddenProject, error: hiddenProjectError } = await bob
      .from("projects").select("id").eq("id", privateProjectId).maybeSingle();
    expect(hiddenProjectError).toBeNull();
    expect(hiddenProject).toBeNull();

    const selfAdd = await bob.rpc("add_project_member", {
      p_project_id: privateProjectId,
      p_target_user_id: bobId,
    });
    expect(selfAdd.error).not.toBeNull();

    const ownerTransfer = await bob.rpc("transfer_workspace_owner", {
      p_workspace_id: aliceWorkspaceId,
      p_new_owner_id: bobId,
    });
    expect(ownerTransfer.error).not.toBeNull();

    const roleEscalation = await bob.rpc("change_workspace_member_role", {
      p_workspace_id: aliceWorkspaceId,
      p_target_user_id: bobId,
      p_role: "owner",
    });
    expect(roleEscalation.error).not.toBeNull();

    const invalidAssignee = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Invalid assignee fixture",
      assignee_id: bobId,
    });
    expect(invalidAssignee.error).not.toBeNull();

    const foreignSource = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Cross-project source fixture",
      source_message_id: bobMessageId,
    });
    expect(foreignSource.error).not.toBeNull();

    const { error: addMemberError } = await alice.rpc("add_project_member", {
      p_project_id: privateProjectId,
      p_target_user_id: bobId,
    });
    expect(addMemberError).toBeNull();

    const { data: visibleProject, error: visibleProjectError } = await bob
      .from("projects").select("id").eq("id", privateProjectId).maybeSingle();
    expect(visibleProjectError).toBeNull();
    expect(visibleProject?.id).toBe(privateProjectId);

    const sourceMessage = await alice.from("messages").insert({
      project_id: privateProjectId,
      body: "Convert this reviewed message into a task",
    }).select("id").single();
    expect(sourceMessage.error).toBeNull();
    const convertedTask = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Reviewed message follow-up",
      source_message_id: sourceMessage.data!.id,
    }).select("source_message_id, assignee_id, creator_id").single();
    expect(convertedTask.error).toBeNull();
    expect(convertedTask.data).toEqual({
      source_message_id: sourceMessage.data!.id,
      assignee_id: null,
      creator_id: aliceId,
    });

    const validAssignee = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Authorized assignee fixture",
      assignee_id: bobId,
    }).select("id").single();
    expect(validAssignee.error).toBeNull();
    const assigneeComplete = await bob.from("tasks").update({ status: "completed" }).eq("id", validAssignee.data!.id);
    expect(assigneeComplete.error).toBeNull();

    const creatorTask = await alice.from("tasks").insert({
      project_id: privateProjectId,
      title: "Creator-only edit fixture",
    }).select("id").single();
    expect(creatorTask.error).toBeNull();
    const nonAssigneeEdit = await bob.from("tasks").update({ title: "Unauthorized edit" }).eq("id", creatorTask.data!.id);
    expect(nonAssigneeEdit.error).not.toBeNull();
  });

  it("blocks writes to archived projects and removes access after workspace membership revocation", async () => {
    const { error: archiveError } = await alice
      .from("projects").update({ status: "archived" }).eq("id", privateProjectId);
    expect(archiveError).toBeNull();

    const archivedWrite = await alice
      .from("messages").insert({ project_id: privateProjectId, body: "Archived project write" });
    expect(archivedWrite.error).not.toBeNull();

    const { error: restoreError } = await alice
      .from("projects").update({ status: "active" }).eq("id", privateProjectId);
    expect(restoreError).toBeNull();

    const { error: removeError } = await alice.rpc("remove_workspace_member", {
      p_workspace_id: aliceWorkspaceId,
      p_target_user_id: bobId,
    });
    expect(removeError).toBeNull();

    const { data: revokedProject, error: revokedError } = await bob
      .from("projects").select("id").eq("id", privateProjectId).maybeSingle();
    expect(revokedError).toBeNull();
    expect(revokedProject).toBeNull();
  });

  it("applies the shared AI limit atomically under concurrent authenticated requests", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 25 }, () => alice.rpc("consume_ai_rate_limit", { p_project_id: privateProjectId })),
    );
    expect(attempts.every((attempt) => attempt.error === null)).toBe(true);
    expect(attempts.filter((attempt) => attempt.data === true)).toHaveLength(20);
    expect(attempts.filter((attempt) => attempt.data === false)).toHaveLength(5);
  });

  it("enforces the rolling 60-write cap atomically across concurrent requests", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 65 }, (_, index) => rateClient.from("messages").insert({
        project_id: rateProjectId,
        body: `Rate limit fixture ${index}`,
      })),
    );
    expect(attempts.filter((attempt) => attempt.error === null)).toHaveLength(59);
    expect(attempts.filter((attempt) => attempt.error !== null)).toHaveLength(6);
  });
});
