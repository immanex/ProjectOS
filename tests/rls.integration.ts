import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const anonKey = process.env.TEST_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceRoleKey) {
  throw new Error("Set TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, and TEST_SUPABASE_SERVICE_ROLE_KEY to run local RLS tests.");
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
