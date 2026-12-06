# Requirements Document

## Introduction

ProjectOS is a general-purpose intelligent connected project operating system designed for both technical and non-technical users. Teams of any composition — developers, designers, marketers, operations staff, and leadership — use ProjectOS to organize projects, communicate, track tasks, record decisions, manage files, and coordinate work across tools, all inside a single platform.

The application is a Kiroween 2026 Frankenstein hackathon submission with a deadline of **December 4, 2026**, and is designed to evolve into a sustainable commercial product.

The MVP preserves the project-centric structure, navigation patterns, and dark visual identity demonstrated in `ProjectOS-MVP.html`: a persistent left sidebar with workspace navigation and project list, a top breadcrumb bar, and tabbed project workspaces. The MVP delivers all project workspace tabs as fully functional, server-persisted, and real-time-connected features — no demo data, no fake functionality, and no unfinished placeholders.

The application is built using React 18, TypeScript, Vite, Supabase (Auth + Database + Realtime + Storage), Tailwind CSS, and shadcn/ui.

## Product authority and transformation scope

The authoritative product definition is [`docs/PRODUCT_VISION.md`](../../../docs/PRODUCT_VISION.md). ProjectOS is an intelligent operating layer for businesses that connects existing applications, understands authorized operational context, preserves sourced organizational knowledge, and enables approved actions. It is not primarily a task manager and does not require customers to migrate their systems of record.

Requirements 1–9 below preserve the native ProjectOS MVP and its current compatibility features. They are not a claim that every runtime scenario is verified. Notion task synchronization remains optional compatibility functionality. Requirements 10–14 define the revised knowledge, security, intelligence, action, and workspace experience and supersede any older wording that makes task synchronization the product's primary integration goal.

Implementation status and gaps are tracked in [`docs/IMPLEMENTATION_PROGRESS.md`](../../../docs/IMPLEMENTATION_PROGRESS.md); this spec must not be read as proof that an acceptance criterion is implemented.

---

## Glossary

- **Platform**: The ProjectOS web application as a whole.
- **User**: An authenticated individual with an account on the Platform.
- **Workspace**: A top-level organizational unit owned by one User and shared with Members.
- **Member**: A User who has been granted access to a Workspace.
- **Role**: The access level of a Member within a Workspace (`owner`, `admin`, `member`).
- **Project**: A collaborative unit inside a Workspace containing Chat, Tasks, Files, Decisions, and an AI Assistant.
- **Task**: A discrete unit of work inside a Project with a title, description, assignee, priority, deadline, and status.
- **Message**: A text post sent by a Member inside a Project's Chat channel.
- **Decision**: A recorded team agreement attached to a Project, with a title, rationale, and author.
- **Files**: Binary and document attachments uploaded to a Project, stored in Supabase Storage and distinct from Decision records.
- **AI_Assistant**: The in-app assistant that searches and synthesizes Project knowledge using stored records.
- **Integration**: A server-side provider connection for a Workspace plus one or more explicit Project-to-source mappings.
- **Integration_Credential**: Encrypted OAuth token or API key stored server-side for a configured Integration.
- **External_Task**: A Task imported from or synchronized with a third-party system (e.g., Notion), identified by its Project integration mapping and external record ID.
- **Sync_Status**: The current state of an External_Task's synchronization (`synced`, `pending`, `failed`, `conflict`, `disconnected`, `missing`, `uncertain`, `reconciliation_required`, `deleted_externally`).
- **Project_Visibility**: The access mode of a Project within a Workspace: `workspace-visible` (accessible to all authorized Workspace Members) or `private` (accessible only to the Workspace owner and explicitly added Project Members).
- **RLS**: Row Level Security policies enforced by Supabase on every database table.
- **Realtime_Channel**: A Supabase Realtime subscription scoped to a single Project.
- **Auth_Provider**: An authentication method supported by Supabase Auth (email/password, OAuth).
- **JWT**: A JSON Web Token issued by Supabase Auth representing an authenticated session.
- **Supabase**: The backend-as-a-service providing Auth, PostgreSQL database, Realtime, and Storage.
- **Vite**: The build tool and development server for the React frontend.
- **Vitest**: The unit and integration test runner for the Platform.
- **Playwright**: The end-to-end browser test framework for the Platform.
- **P0**: Essential hackathon functionality — must be complete before the December 4, 2026 deadline.
- **P1**: Additional functionality implemented only after all P0 items are stable and complete.
- **P2**: Future commercial product functionality, not in scope for the hackathon.

---

## Requirements

### Requirement 1: Native Workspace Foundation

**User Story:** As a team member using ProjectOS natively or in a hybrid workspace, I want project work to be organized in a consistent workspace, so that native conversations, tasks, files, decisions, and project context remain useful alongside connected applications.

#### Acceptance Criteria

1. THE Platform SHALL render a persistent left sidebar containing the workspace logo, primary navigation links (Overview, My Tasks, Project Assistant, Integrations, Settings), a labeled project list, and a user profile section — matching the layout established in `ProjectOS-MVP.html`. **(P0)**
2. THE Platform SHALL render each project as a workspace with six tabs: Overview, Chat, Tasks, Files, Decisions, and AI Assistant. **(P0)**
3. WHEN a User navigates to the Overview tab, THE Platform SHALL display project name, description, task completion percentage, counts of open and completed tasks, message count, and decision count. **(P0)**
4. WHEN a User navigates to the Overview tab, THE Platform SHALL display a progress bar reflecting task completion percentage, computed as `completed_tasks / total_tasks * 100` rounded to the nearest integer; WHEN `total_tasks` is 0, THE Platform SHALL display 0%. **(P0)**
5. THE Platform SHALL display a top breadcrumb bar showing the current workspace section and the active project name on every project view. **(P0)**
6. THE Platform SHALL display four summary statistics on the dashboard: active project count, open task count, completed task count, and saved decision count — computed live from the database. **(P0)**
7. WHEN the Platform has no projects in a workspace, THE Platform SHALL display an empty-state prompt inviting the User to create the first project. **(P0)**
8. THE Platform SHALL display recent activity on the dashboard, ordered by descending event timestamp, showing the most recent seven events across all projects in the Workspace. **(P1)**
9. THE Platform SHALL support responsive layout, collapsing the sidebar into a toggle menu on viewports narrower than 680 pixels. **(P0)**
10. THE Platform SHALL persist all user-generated data to the Supabase database; no localStorage-only persistence is permitted in production. **(P0)**
11. THE Platform SHALL provide a list view on the Tasks tab as the default task display. **(P0)**
12. WHERE a Kanban board view is enabled, THE Platform SHALL display Tasks in columns grouped by status with drag-and-drop reordering between columns. **(P1)**
13. THE Platform SHALL preserve a clean, responsive, and accessible interface suitable for non-technical users, including clear labels, tooltips, and meaningful empty states. **(P0)**

---

### Requirement 2: Authentication and Workspace Permissions

**User Story:** As a workspace owner, I want to control who can access my workspace and at what permission level, so that project data is visible only to authorized Members.

#### Acceptance Criteria

1. THE Platform SHALL allow a User to register an account using an email address and password via Supabase Auth. **(P0)**
2. THE Platform SHALL allow a User to sign in using an email address and password. **(P0)**
3. WHERE Google OAuth is configured in the Supabase project, THE Platform SHALL allow a User to sign in using a Google account. **(P1)**
4. WHEN a User registers, THE Platform SHALL create a default personal Workspace owned by that User. **(P0)**
5. WHEN a User registers, THE Platform SHALL send a confirmation email via Supabase Auth before granting access to workspace features. **(P0)**
6. THE Platform SHALL enforce three Member roles within a Workspace: `owner`, `admin`, and `member`. **(P0)**
7. WHILE a User holds the `owner` role in a Workspace, THE Platform SHALL allow that User to invite Members and change Member roles. **(P0)**
8. WHILE a User holds the `admin` role in a Workspace, THE Platform SHALL allow that User to create, edit, and delete Projects, invite Members, and manage Tasks and Decisions. **(P0)**
9. WHILE a User holds the `member` role in a Workspace, THE Platform SHALL allow that User to view all Projects, post Messages, create and complete Tasks assigned to themselves, and record Decisions. **(P0)**
10. WHEN a User attempts to access a resource belonging to a Workspace they are not a Member of, THE Platform SHALL return an authorization error and redirect the User to their own workspace dashboard. **(P0)**
11. THE Platform SHALL enforce all data-access rules using Supabase RLS policies on every database table; no access control logic shall rely solely on frontend routing. **(P0)**
12. THE Platform SHALL proactively refresh the JWT before it expires using the Supabase Auth refresh token, rather than waiting for a failed API call to trigger refresh. **(P0)**
13. WHEN session refresh fails, THE Platform SHALL redirect the User to the sign-in page and clear all cached session state. **(P0)**
14. THE Platform SHALL allow an authorized Workspace `owner` or `admin` to invite an email address through a server-side operation that stores the intended Workspace, normalized email, expiry, and single-use status before sending a Supabase Auth invitation. **(P0)**
15. WHEN an invited User accepts the invitation link, THE Platform SHALL verify the single-use, unexpired invitation and matching authenticated email server-side before adding that User as a `member` of the intended Workspace. A client-supplied workspace ID SHALL NOT create membership. **(P0)**
16. THE Platform SHALL allow a User to create a named Workspace during or after registration. **(P0)**
17. THE Platform SHALL allow a User to belong to multiple Workspaces and switch between them from the sidebar. **(P0)**
18. THE Platform SHALL allow an `owner` or `admin` to remove a Member from a Workspace. **(P0)**
19. THE Platform SHALL allow a User to edit a Workspace name and description. **(P1)**
20. THE Platform SHALL allow a Workspace `owner` to delete the Workspace and all its data permanently; THE Platform SHALL require an explicit confirmation step before deletion. **(P1)**
21. THE Platform SHALL support two Project visibility modes: `workspace-visible` and `private`.
   - `workspace-visible` Projects are accessible to all authorized Members of the Workspace (subject to their workspace role).
   - `private` Projects are accessible only to the Workspace `owner` and Members who have been explicitly added to the Project.
   **(P0)**
22. WHEN a Member attempts to access a `private` Project they have not been explicitly added to, THE Platform SHALL deny access regardless of workspace role, including the Workspace `owner` role. A user who creates a private Project SHALL be added explicitly as its initial Project Member. **(P0)**

**Project Management**

23. THE Platform SHALL allow an `owner` or `admin` to create a Project inside a Workspace by providing a project name (required), description (optional), optional start date, optional deadline, status (`active`, `archived`), and a visual identifier (colour or emoji). **(P0)**
24. THE Platform SHALL record the creator of each Project as the Project owner at time of creation. **(P0)**
25. THE Platform SHALL allow an `owner` or `admin` to edit a Project's name, description, start date, deadline, status, and visual identifier. **(P0)**
26. THE Platform SHALL allow an `owner` or `admin` to archive a Project; archived Projects SHALL remain readable but SHALL reject writes to project content, file uploads, and integration synchronization until the Project is restored. **(P0)**
27. THE Platform SHALL allow a Workspace `owner` to permanently delete a Project and all its associated data (Tasks, Messages, Decisions, Files); THE Platform SHALL require an explicit confirmation step before deletion. **(P0)**
28. THE Platform SHALL allow an authorized `owner` or `admin` to manage Project membership through a server-validated operation. Candidates SHALL already belong to the Project's Workspace. Workspace role alone SHALL NOT grant access to a private Project, and a caller SHALL NOT use membership management to add themselves to a private Project without independent authorization. **(P0)**
29. THE Platform SHALL display Projects in the sidebar project list with their visual identifier (colour or emoji), name, and status. **(P0)**
30. THE Platform SHALL enforce Project visibility and Project membership consistently across: database RLS policies, Supabase Storage access policies, Realtime_Channel subscriptions, AI context retrieval, and Integration data access. **(P0)**
31. WHEN a Member is removed from a Project or Workspace, THE Platform SHALL revoke subsequent database, Storage, Realtime, AI, and integration access on the next server request and remove that user's stale project data from application caches. **(P0)**
32. WHEN project-level access conflicts with workspace-level access (including a Workspace `owner` or `admin` who is not a member of a `private` Project), THE Platform SHALL apply the more restrictive Project permission. **(P0)**
33. THE Platform SHALL allow password recovery through Supabase Auth and SHALL return the User to the application through a verified recovery flow. **(P0)**
34. THE Platform SHALL clear authenticated TanStack Query caches and Zustand session state on sign-out or session failure. It SHALL discard cached data for a Project immediately when current authorization is revoked. **(P0)**
35. Workspace ownership and role changes SHALL be performed atomically through an authorized server-side operation; ordinary clients SHALL NOT set owner or role fields directly. **(P0)**

---

### Requirement 3: Real-Time Project Communication

**User Story:** As a project team member, I want messages I send to appear for all other members in real time, so that the team can collaborate without refreshing the page.

#### Acceptance Criteria

1. WHEN a Member sends a Message in a Project's Chat tab, THE Platform SHALL persist the Message to the database and broadcast it to all subscribers of that Project's Realtime_Channel; under typical conditions (fewer than 100 concurrent subscribers, local-network Supabase instance), message delivery SHOULD complete within 1 second of submission. **(P0)**
2. WHEN a Member is viewing a Project's Chat tab, THE Platform SHALL display incoming Messages from other Members in real time without requiring a page refresh. **(P0)**
3. THE Platform SHALL scope each Realtime_Channel to a single Project; messages from one Project SHALL NOT appear in another Project's channel. **(P0)**
4. WHEN a Member sends a Message, THE Platform SHALL display the sender's display name, message body, and timestamp on every connected client. **(P0)**
5. THE Platform SHALL display Chat messages in ascending chronological order, with the most recent message visible at the bottom of the message list. **(P0)**
6. WHEN a Chat message list exceeds the visible area, THE Platform SHALL automatically scroll to the bottom when a new Message is received. **(P0)**
7. THE Platform SHALL accept Message text up to 5,000 characters; IF a User submits a Message exceeding 5,000 characters, THEN THE Platform SHALL reject the submission and display a character-count error. **(P0)**
8. THE Platform SHALL apply Supabase RLS to the messages table so that only authenticated Project Members, as determined by the Project visibility rules, can read or insert messages for that Project. Workspace membership alone SHALL NOT grant access to private Project messages. **(P0)**
9. WHEN a Member disconnects and reconnects, THE Platform SHALL re-subscribe to the Project's Realtime_Channel and load any messages sent during the disconnection. **(P0)**
10. THE Platform SHALL display a visual indicator when the Realtime_Channel connection is lost, and remove the indicator when the connection is restored. **(P0)**
11. THE Platform SHALL load Chat messages in pages of at most 50, and SHALL provide a "Load earlier messages" mechanism for accessing older messages. **(P1)**
12. IF a Message fails to persist to the database, THEN THE Platform SHALL display an error on the sender's client and SHALL NOT display the message as successfully delivered. **(P0)**
13. THE Platform SHALL deduplicate incoming Realtime events to prevent the same message appearing twice after reconnection. **(P0)**
14. WHEN an authorized Member selects a Message and chooses "Convert to Task", THE Platform SHALL open a pre-populated task creation form containing the message body as the task description and an empty assignee field; THE Member SHALL review and may edit the title, description, assignee, and deadline before confirming; THE Platform SHALL NOT automatically assign the task to the message author; WHEN confirmed, THE Platform SHALL create the Task and record the originating `source_message_id`. **(P0)**
15. THE Platform SHALL allow a Member to reply to a specific Message, displaying the reply as a thread beneath the original message with a reference to the original. **(P1)**
16. THE Platform SHALL allow a Member to edit their own Message; WHEN a Message has been edited, THE Platform SHALL display an "edited" indicator and the edit timestamp. **(P1)**
17. THE Platform SHALL allow a Member to delete their own Message; deleted messages SHALL be replaced with "[message deleted]" to preserve thread continuity. **(P1)**
18. THE Platform SHALL display an unread message count indicator per project in the sidebar for Messages received since the Member's last view of that project's Chat tab. **(P1)**
19. WHEN a Member types an `@` followed by a Workspace Member's name in a Message, THE Platform SHALL highlight the mention in the message display and trigger a notification for the mentioned Member. **(P1)**
20. THE Platform SHALL allow a Member to attach image and common document files to a Message. **(P1)**

> **Note:** Voice calls, video calls, and direct messaging between individual Members are outside the hackathon scope. **(P2)**

---

### Requirement 4: Task and Deadline Management

**User Story:** As a project team member, I want to create, assign, prioritize, and track tasks with deadlines and statuses, so that the team knows what work is in progress, what is overdue, and what is complete.

#### Acceptance Criteria

1. THE Platform SHALL allow an authorized Project Member to create a Task inside an active Project by providing a title (required), description (optional), assignee (optional authorized Project Member), priority level, deadline (optional date), and initial status. The server SHALL set the creator identity from the authenticated session. **(P0)**
2. THE Platform SHALL enforce three priority levels for Tasks: `high`, `medium`, and `low`. **(P0)**
3. THE Platform SHALL enforce four status values for Tasks: `todo`, `in_progress`, `in_review`, and `completed`. **(P0)**
4. THE Platform SHALL record `created_at`, `updated_at`, and `creator` fields on every Task. **(P0)**
5. THE Platform SHALL distinguish native and external Tasks and associate each external record with its authorized integration connection, external source, and external record identity. External identities SHALL be unique per connection and SHALL NOT be trusted from browser-supplied fields. **(P0)**
6. THE Platform SHALL persist sync status, last successful synchronization, remote modification version/time, the last successful field baseline, and durable write-back operation status for external Tasks. **(P0)**
7. THE Platform SHALL allow an authorized Project Member to edit supported Task fields in an active Project. Assignees SHALL be authorized Project Members; creator, workspace, sync, and external identity fields SHALL be server-managed. **(P0)**
8. WHEN a Member sets a Task's status to `completed`, THE Platform SHALL record the completion timestamp on the Task. **(P0)**
9. WHEN a Task's deadline is in the past and the Task's status is not `completed`, THE Platform SHALL display the Task with a visible overdue indicator. **(P0)**
10. THE Platform SHALL allow a Member to delete a Task they created or that is assigned to themselves, subject to current Project access. A Workspace `admin` or `owner` SHALL NOT bypass private Project access; any broader deletion privilege SHALL be checked server-side and SHALL apply only to an authorized Project Member. **(P0)**
11. THE Platform SHALL display all Tasks for a Project on the Tasks tab, grouped by status: `todo`, `in_progress`, `in_review`, and `completed`. **(P0)**
12. THE Platform SHALL display a "My Tasks" view in the sidebar navigation that lists all Tasks across all Projects in the Workspace that are assigned to the authenticated User. **(P0)**
13. WHEN a Task is created, edited, or deleted, THE Platform SHALL broadcast the change to all Members currently viewing that Project's Tasks tab in real time, without requiring a page refresh. **(P0)**
14. THE Platform SHALL display the Task completion percentage in the Tasks tab, computed as `completed / total * 100` rounded to the nearest integer; WHEN the total number of Tasks is 0, THE Platform SHALL display 0%. **(P0)**
15. IF a Member attempts to create a Task with a blank title, THEN THE Platform SHALL reject the submission and display a validation error. **(P0)**
16. THE Platform SHALL allow a Member to filter Tasks on the My Tasks view by Project, by priority, by status, and by assignee. **(P0)**
17. THE Platform SHALL display an `is_external` indicator on External_Tasks so that Members can distinguish native tasks from synchronized tasks at a glance. **(P0)**
18. WHEN a Task is created from a Message using the "Convert to Task" action, THE Platform SHALL record the originating `source_message_id` on the Task; this reference SHALL be stored regardless of subsequent edits to the Task. **(P0)**
19. WHERE a Kanban board view is enabled, THE Platform SHALL allow a Member to drag a Task between status columns to update its status. **(P1)**
20. THE Platform SHALL support subtask relationships, allowing a Task to have child Tasks. **(P2)**
21. THE Platform SHALL support time tracking on Tasks. **(P2)**

---

### Requirement 5: Project Files and Decision History

**User Story:** As a project team member, I want to upload files and record key decisions in a project, so that the team has a durable, searchable knowledge base of attachments and agreements.

#### Acceptance Criteria

**Files Tab**

1. THE Platform SHALL provide a dedicated Files tab in every Project workspace. **(P0)**
2. THE Platform SHALL allow an authorized Project Member to upload files to the Files tab through a server-validated upload operation. Direct browser uploads that bypass server validation SHALL be denied. **(P0)**
3. THE Platform SHALL support the following file types for upload at P0: PDF (`.pdf`), plain text (`.txt`), Markdown (`.md`), PNG (`.png`), and JPEG (`.jpg`, `.jpeg`). **(P0)**
3b. THE Platform SHOULD additionally support Microsoft Word (`.doc`, `.docx`), Microsoft Excel (`.xls`, `.xlsx`), Microsoft PowerPoint (`.ppt`, `.pptx`), and GIF (`.gif`) in a P1 release. **(P1)**
4. THE Platform SHALL validate uploaded file types using server-side MIME type inspection in addition to client-side extension checking. **(P0)**
5. IF a Member attempts to upload a file larger than the configurable 10 MB initial limit, THEN THE Platform SHALL reject the upload and display a file-size error. **(P0)**
6. WHEN a file is uploaded, THE Platform SHALL store a metadata record (name, uploader, upload timestamp, storage path, file size, MIME type) and display it in the Files tab. **(P0)**
7. THE Platform SHALL apply private Supabase Storage policies that enforce both workspace membership and Project visibility, including explicit membership for private Projects. **(P0)**
8. THE Platform SHALL generate short-lived Supabase Storage signed URLs (no longer than 10 minutes) for authorized file downloads and SHALL document that issued URLs remain usable until expiry. **(P0)**
9. THE Platform SHALL allow an authorized Project Member to delete their own file; broader deletion rights SHALL require current Project access and a server-side role check. **(P0)**
10. IF the per-Workspace Storage quota of 5 GB is exceeded, THEN THE Platform SHALL prevent further uploads and display a quota-exceeded error. **(P1)**
11. THE Platform SHALL display the total count of Files on the Project's Overview tab. **(P0)**

> **Note:** Native collaborative document editing is outside the hackathon scope. **(P2)**

**Decisions Tab**

12. THE Platform SHALL allow any Member to record a Decision by providing a title and a free-text rationale. **(P0)**
13. THE Platform SHALL persist each Decision with the author's display name and a creation timestamp. **(P0)**
14. THE Platform SHALL display the Decision log in reverse chronological order on the Decisions tab. **(P0)**
15. WHEN a Member deletes a Decision, THE Platform SHALL remove it from the database; THE Platform SHALL restrict deletion to the Decision's author, Workspace `admin`, or `owner`. **(P0)**
16. THE Platform SHALL display the total count of Decisions on the Project's Overview tab. **(P0)**
17. THE Platform SHALL allow a Decision to be linked to a source Message; WHEN linked, THE Platform SHALL display a reference to the original message on the Decision record. **(P1)**
18. WHEN a Member converts a Message into a Decision, THE Platform SHALL pre-populate the Decision rationale with the message body and record the `source_message_id` on the Decision. **(P1)**

---

### Requirement 6: Native Project AI Baseline

**User Story:** As a project team member, I want to ask natural-language questions about authorized native project records and receive grounded answers, so that I can get project context without reading every record.

#### Acceptance Criteria

1. THE Platform SHALL provide an AI Assistant tab in each Project workspace that accepts a free-text question from a Member. **(P0)**
2. WHEN a Member submits a question, THE Platform SHALL query the project's Messages, Tasks, and Decisions from the database and construct a context-grounded prompt. **(P0)**
3. THE Platform SHALL send the constructed prompt to a configurable OpenAI-compatible AI completion endpoint and stream the response back to the Member. **(P0)**
4. WHEN the AI completion endpoint returns a response, THE Platform SHALL display the response below the question input, clearly attributed as AI-generated and not a team member's statement. **(P0)**
5. THE Platform SHALL provide at least four pre-built prompt shortcuts: "Project summary", "Open tasks", "Pending tasks", and "Key decisions", each triggering a predefined query. **(P0)**
6. WHEN the AI completion endpoint is unavailable or returns an error, THE Platform SHALL display a user-readable error message and SHALL NOT expose raw API error details to the Member. **(P0)**
7. THE Platform SHALL NOT send data from one Project to the AI endpoint on behalf of a question asked in a different Project. **(P0)**
8. THE Platform SHALL store the AI API key as a server-side environment variable and SHALL NOT expose it to the client bundle. **(P0)**
9. THE Platform SHALL support a configurable AI provider: the endpoint URL and model SHALL be configurable via environment variables. **(P0)**
10. THE Platform SHALL implement bounded context retrieval: only the most relevant records up to a configurable limit (default 50) SHALL be included in the AI prompt to prevent token overflow. **(P0)**
11. THE Platform SHALL implement server-side prompt-injection protection: user-supplied text included in the AI prompt SHALL be clearly delimited and labeled as untrusted input. **(P0)**
12. THE Platform SHALL implement one atomic server-side rate limit shared by `ai-query` and `ai-extract` of 20 AI requests per Member per hour per Workspace; IF the limit is exceeded, THEN THE Platform SHALL return a rate-limit error message to the Member. **(P0)**
13. THE Platform SHALL allow a Member to select one or more Chat Messages and request the AI to extract proposed tasks, commitments, and decisions from the selected conversation. **(P0)**
14. WHEN the AI extracts proposed actions from a conversation, THE Platform SHALL display each proposed action (task or decision) for user review, editing, approval, or rejection before creating any record. **(P0)**
15. THE Platform SHALL NOT create or modify any project record (task, decision, file) based on AI output without explicit user approval. **(P0)**
16. WHEN the AI identifies a proposed task, THE Platform SHALL display its extracted title, description, and any explicitly stated deadline or assignee; fields that cannot be determined from the conversation SHALL remain blank and THE Platform SHALL NOT invent values for those fields. **(P0)**
17. WHEN the AI Assistant is disabled for a Workspace (`assistant_disabled` is true), THE Platform SHALL display the unavailability notice to ALL Members regardless of their role. **(P0)**
18. THE Platform SHALL allow the AI Assistant to be disabled per Workspace by an `owner` or `admin`. **(P0)**
19. WHEN the AI extracts proposed tasks or decisions from a conversation, THE Platform SHALL include a source reference on each proposed action linking it to the specific Message(s) it was derived from; this reference SHALL be displayed to the Member during the review and approval step. **(P0)**
20. THE Platform SHALL validate structured AI outputs (extracted task titles, descriptions, deadlines, assignees) server-side before displaying them to the Member; retrieved project content and user input SHALL be treated as untrusted data; submitted message IDs SHALL be reloaded under current Project authorization; assignees SHALL resolve only to authorized Project participants; and every approved create operation SHALL be separately authorized. **(P0)**

> **Current boundary:** Cross-project reasoning, external-source retrieval, and proactive operational intelligence belong to Requirements 10 and 12. They must not be enabled until resource-level permission filtering and source provenance work.

---

### Requirement 7: Integration Foundation and Notion Compatibility

**User Story:** As a team using existing business applications, I want ProjectOS to connect to selected authorized resources and understand them alongside native context, while keeping each external application authoritative for its own records.

The Notion task import and synchronization criteria below describe an optional compatibility capability. They do not make task mapping a required setup step or the default integration experience. External knowledge discovery and audience policy are defined in Requirements 10 and 11.

#### Acceptance Criteria

**Integration Architecture**

1. THE Platform SHALL implement a server-side plugin registry with an Integration interface, provider adapters, and a separate adapter registration manifest; adding a provider SHALL NOT require rewriting existing adapters or core synchronization logic. **(P0)**
2. THE Platform SHALL store Integration_Credentials encrypted at rest using authenticated encryption, unique nonces, and server-side key management; credentials SHALL NOT be stored in plaintext in the database, browser, logs, or error messages. **(P0)**
3. THE Platform SHALL perform all Integration authorization and data-fetch operations server-side; Integration_Credentials SHALL NOT be transmitted to or stored in the browser. **(P0)**
4. THE Platform SHALL record each Integration's connection status, last-sync timestamp, and error state, and display this information in the Integrations settings UI. **(P0)**
5. THE Platform SHALL provide an Integration configuration UI within Workspace Settings allowing an `owner` or `admin` to add, view, and remove Integrations. **(P0)**

**Notion Integration**

6. THE Platform SHALL provide a Notion integration that allows a Workspace `owner` or `admin` to connect a Notion account using the official Notion OAuth flow. **(P0)**
7. WHEN connected, THE Platform SHALL allow the User to select an authorized Notion data source and map supported Notion properties (title, status, deadline) to ProjectOS task fields. **(P0)**
8. THE Platform SHALL import tasks from the selected Notion data source into the specified authorized ProjectOS Project, recording the connection, external source, and Notion page identity with an initial `sync_status`. **(P0)**
9. THE Platform SHALL display imported Notion tasks alongside native tasks in the Tasks tab, with a visible external-source indicator. **(P0)**
10. THE Platform SHALL allow authorized Members to choose, when creating a Task in ProjectOS, whether to create it as a native-only Task or as a synchronized Task written to the mapped Notion data source; for synchronized Tasks, THE Platform SHALL record the returned Notion page identity against its connection and external source. **(P0)**
11. THE Platform SHALL allow authorized Members to update supported Notion task fields (title, status, deadline) from ProjectOS, writing the change back to Notion. **(P0)**
12. THE Platform SHALL provide a manual "Refresh from Notion" action that fetches the latest changes from Notion and updates matching tasks using their connection, external source, and external record identity. **(P0)**
13. THE Platform SHALL prevent duplicate imports with a database unique constraint on `(connection_id, external_record_id)` and concurrency-safe upsert behavior; repeated and concurrent imports of the same record SHALL produce one local Task. **(P0)**
14. THE Platform SHALL display a visible synchronization failure indicator on affected tasks and provide a retry mechanism when a sync operation fails. **(P0)**
15. THE Platform SHALL allow an `owner` or `admin` to disconnect the Notion integration; WHEN disconnected, THE Platform SHALL retain existing imported tasks and set their `sync_status` to `disconnected`. **(P0)**
16. THE Platform SHALL provide reliable manual synchronization for the MVP and document its limits in the README. Automatic synchronization is deferred. **(P0)**
17. THE Platform SHALL NOT simulate a working Notion integration; all data displayed to Members SHALL reflect real API responses from Notion. **(P0)**

**Synchronization Integrity**

18. WHEN a synchronization conflict is detected (both local and remote supported fields changed relative to the last successful synchronization baseline), THE Platform SHALL surface the conflict rather than silently overwriting data. Modification timestamps from different systems SHALL NOT be compared to one another as the sole conflict test. **(P0)**
19. THE Platform SHALL persist write-back operations and their outcomes before retrying. It SHALL NOT assume that Notion supports idempotency keys for page creation or blindly retry a creation with an uncertain outcome. Ambiguous operations SHALL be reconciled safely or held for user review. **(P0)**
20. THE Platform SHALL define a field mapping between Notion properties and ProjectOS task fields (title → title, status → status, date → deadline); unmapped or unsupported Notion properties SHALL be ignored and SHALL NOT cause import failures. **(P0)**
21. WHEN a Notion task is confirmed deleted or moved to trash, THE Platform SHALL set `sync_status` to `deleted_externally` and prompt the Member to retain or remove it locally. Absence from an incomplete, failed, unauthorized, or partially paginated query SHALL NOT be treated as deletion. **(P0)**

**Future Integration Architecture**

22. THE Integration architecture SHALL be designed to support future connectors for Slack (notifications), Google Drive (file attachments), Google Calendar (deadline sync), Trello, Asana, ClickUp, GitHub (repository linking and issue sync), and WhatsApp Business, without requiring those connectors to be implemented in the hackathon. **(P1)**
23. THE Platform MAY provide generic outgoing webhooks that deliver a JSON payload to a configured HTTPS URL when a specified event occurs (Task created, Task completed, Decision recorded, Message posted). **(P1)**
24. THE Platform MAY provide a Slack incoming notification integration that posts a formatted message to a configured Slack Incoming Webhook URL when a specified event occurs. **(P1)**

---

### Requirement 8: Security, Privacy, and Data Isolation

**User Story:** As a workspace owner, I want all project data to be isolated from other workspaces and protected against unauthorized access, so that confidential information stays within the team.

#### Acceptance Criteria

1. THE Platform SHALL apply Supabase RLS policies to every table containing user-generated data; no table SHALL be accessible to anonymous requests unless explicitly intended. **(P0)**
2. THE Platform SHALL enforce Workspace-level data isolation: no query executed in the context of Workspace A SHALL return rows belonging to Workspace B, as enforced by RLS policies on each table. **(P0)**
3. THE Platform SHALL sanitize all user-supplied text before rendering it in the browser to prevent cross-site scripting (XSS); no raw HTML from user input SHALL be rendered as markup. **(P0)**
4. THE Platform SHALL use parameterized queries or Supabase client methods for all database operations; no SQL string interpolation of user input is permitted. **(P0)**
5. THE Platform SHALL enforce HTTPS for all client-to-server communication; plain HTTP requests SHALL be redirected to HTTPS at the deployment layer. **(P0)**
6. THE Platform SHALL store the Supabase service role key exclusively in server-side runtime environment variables; it SHALL NOT be embedded in the client-side bundle or committed to source control. **(P0)**
7. THE Platform SHALL store the AI API key exclusively in server-side runtime environment variables; it SHALL NOT be embedded in the client-side bundle or committed to source control. **(P0)**
8. THE Platform SHALL apply Content Security Policy headers on all responses to restrict the origins from which scripts, styles, and media may load. **(P0)**
9. WHEN a Member is removed from a Workspace, THE Platform SHALL immediately revoke that Member's RLS access to all tables scoped to that Workspace. **(P0)**
10. THE Platform SHALL log authentication events (sign-in, sign-out, failed sign-in, invitation accepted) to an audit log table accessible only to Workspace `owner` members. **(P0)**
11. IF a Member submits more than 60 write operations within any 60-second window, THEN THE Platform SHALL throttle subsequent requests using atomic database or server-side counters that cannot be bypassed with direct client requests. **(P0)**
12. THE Platform SHALL ensure that private Supabase Storage bucket policies mirror workspace and project authorization: a Member can access objects only for Projects they can currently access, including explicit membership for `private` Projects. **(P0)**
13. THE Platform SHALL encrypt Integration_Credentials at rest; plaintext credentials SHALL NOT appear in the database, logs, or error messages. **(P0)**
14. THE Platform SHALL perform server-side authorization checks for all privileged operations (workspace management, project management, integration configuration, AI queries); client-side permission checks are supplementary only. **(P0)**
15. THE Platform SHALL implement server-side prompt-injection safeguards: user-supplied content included in AI prompts SHALL be wrapped in explicit delimiters and labeled as untrusted. **(P0)**
16. THE Platform SHALL implement secure OAuth handling: the server SHALL generate and persist state bound to the authenticated user, intended Workspace, provider, and expiry; state SHALL be single-use; authorization codes and tokens SHALL be exchanged server-side only; and authorization SHALL be revalidated before completing the callback. **(P0)**
17. THE Platform SHALL validate actual uploaded file content and size server-side before storing it in Supabase Storage; storage paths SHALL be generated server-side and direct uploads that bypass validation SHALL be denied. **(P0)**
18. THE Platform SHALL handle synchronization conflicts without silent data loss; conflicts SHALL be surfaced to the Member. **(P0)**
19. THE Platform SHALL prevent duplicate external imports with connection-aware database uniqueness and persist write-back operations for safe retry or reconciliation. It SHALL NOT assume that Notion supports idempotency keys for page creation. **(P0)**
20. BEFORE the repository is made public, the developer SHALL run a secret-scanning tool (e.g., `git-secrets` or `trufflehog`) to verify no credentials or API keys are committed to source control; this process SHALL be documented in the README. **(P0)**
21. THE Platform SHALL apply project-level RLS policies and Storage access controls in addition to workspace-level controls. **(P0)**
22. THE Platform SHALL implement SSRF protection for configurable Webhook URLs: only HTTPS URLs matching an allowlist of non-private IP ranges SHALL be accepted. **(P1)**
23. THE Platform SHALL write audit log entries for sensitive actions, including workspace creation/deletion, member invite/remove, role change, integration connect/disconnect, AI assistant enable/disable, project membership changes, and file deletion. **(P0)**
24. SECURITY DEFINER functions SHALL use a safe explicit search path, schema-qualified object references, authenticated caller verification, and least-privilege execution grants. Policies SHALL avoid recursive RLS evaluation. **(P0)**
25. The application SHALL avoid confidential content and credentials in logs; database and Edge Function errors returned to Members SHALL use safe, structured messages. **(P0)**
26. When an authenticated session ends or access is revoked, THE Platform SHALL clear the affected user's cached project data and remove its active Realtime subscriptions. **(P0)**
27. THE Platform SHALL keep personal connections and their resources private unless an authorized owner explicitly grants a narrower or broader audience. **(P0)**
28. THE Platform SHALL require a resource-level workspace or project audience before external content can be retrieved for other users. **(P0)**
29. THE Platform SHALL check current resource access before retrieval and again before external actions; stale connection status or revoked audience grants SHALL deny access. **(P0)**
30. THE Platform SHALL make removal of workspace membership, project membership, connection access, and resource grants effective on subsequent reads and writes without relying on a model instruction. **(P0)**
31. THE Platform SHALL audit sensitive sharing, connection, revocation, approval, and execution changes without logging provider credentials or unnecessary confidential content. **(P0)**

---

### Requirement 9: Testing and Deployment

**User Story:** As a developer, I want a tested and reliably deployable application, so that regressions are caught before production and deployments are repeatable and low-risk.

#### Acceptance Criteria

1. THE Platform SHALL include a Vitest test suite covering unit tests for all utility functions, data-transformation logic, and React component rendering. **(P0)**
2. THE Platform SHALL include Vitest integration tests for all Supabase interaction layers (auth, database queries, storage operations) using mocked Supabase clients. **(P0)**
3. FOR ALL functions that serialize or deserialize data (e.g., API payload builders, database row mappers), THE Platform SHALL include a round-trip property test verifying that `deserialize(serialize(x))` produces an equivalent value. **(P0)**
4. THE Platform SHALL include Playwright end-to-end tests for registration and login, workspace and project creation, persistent real-time messaging, task lifecycle, decisions, and secure file operations. **(P0)**
5. THE Platform SHALL target a minimum Vitest statement coverage of 80% across all non-test source files. **(P1)**
6. THE Platform SHALL include a CI pipeline (GitHub Actions) that runs `vitest --run` and the Playwright test suite on every pull request; a failing test SHALL block the pull request from merging. **(P0)**
7. THE Platform SHALL be deployable with the React frontend built via `vite build` producing a static `dist/` output, and server-side endpoints deployed as Supabase Edge Functions or as serverless functions on Vercel/Netlify; the deployment architecture SHALL support separate configuration of frontend and backend environment variables. **(P0)**
8. THE Platform SHALL use environment variable files (`.env.local` for local development, platform environment variables for production) to configure all external service credentials; no credentials SHALL be hardcoded. **(P0)**
9. THE Platform SHALL include a `README.md` documenting reproducible local setup, environment variables, database migrations, deployment instructions, secret scanning, and the license approved by the founder. The final license SHALL NOT be applied and the repository SHALL NOT be publicly published before explicit founder approval. **(P0)**
10. WHEN a Vite production build is executed, THE Platform SHALL produce no TypeScript type errors and no ESLint errors with the project's configured rule set. **(P0)**
11. THE Platform SHALL include Supabase database migrations as versioned SQL files under a `supabase/migrations/` directory, executable via the Supabase CLI. **(P0)**
12. THE Platform SHALL include a database seed script that populates a local Supabase instance with representative demo data sufficient to exercise all six Project tabs. **(P0)**
13. THE Platform SHALL prioritize tests for authentication flows, project access controls, workspace isolation, messaging, task CRUD, AI-assisted extraction, and Notion integration; security and integration integrity tests SHALL NOT be optional. **(P0)**
14. THE Platform SHALL include property-based tests for real synchronization invariants, including concurrent duplicate-import prevention, Notion field mapping, and data transformations; mocked tests alone SHALL NOT establish database idempotency. **(P0)**
15. THE Platform SHALL test RLS and authorization policies against an isolated test Supabase database; mocked tests SHALL NOT substitute for database-level authorization tests. **(P0)**
16. THE Platform SHALL be suitable for public open-source submission to Kiroween 2026; the repository SHALL include an AGPL-3.0 license file (subject to founder approval), a reproducible local setup guide in the README, and a link to the deployed application. **(P0)**
17. THE Platform SHALL preserve the `.kiro/` directory (specs, steering documents, hooks) and ensure it is NOT listed in `.gitignore`; these files SHALL be committed as evidence of Kiro-assisted development. **(P0)**
18. THE Platform SHALL include a local development seed script with clearly labeled test data to distinguish it from production data. **(P0)**
19. WHERE performance targets are defined, THE Platform SHALL specify them relative to realistic test conditions (e.g., concurrent connection count, environment) rather than as absolute network-independent guarantees. **(P1)**
20. THE Platform SHALL include an end-to-end scenario covering Project creation, Team conversation, AI extraction, human approval, local Task creation, Notion write-back, an external update, and ProjectOS refresh. It SHALL separately test OAuth state tampering/replay, cross-project authorization, role escalation, membership revocation, concurrent sync, and ambiguous write-back outcomes. **(P0)**

---

### Requirement 10: Knowledge and Memory Engine

**User Story:** As a business team member, I want ProjectOS to retrieve selected information from our existing applications with source and access context, so that useful knowledge can be reused without migrating the system of record.

#### Acceptance Criteria

1. THE Platform SHALL discover provider resources using identifiers scoped to provider, account/connection, and resource container. **(P0)**
2. THE Platform SHALL require an authorized user to select resources for indexing; a connection alone SHALL NOT make all provider content available to a workspace. **(P0)**
3. THE Platform SHALL store source identity, provenance, last verification/freshness state, and deletion state with each indexed representation. **(P0)**
4. THE Platform SHALL support permission-filtered keyword retrieval before sending content to an AI model; embeddings SHALL not replace resource authorization. **(P0)**
5. WHEN the Platform creates a summary or other derived knowledge, THE Platform SHALL preserve its source provenance and an audience no broader than the sources used. **(P0)**
6. THE Platform SHALL keep personal connections and resources private by default and SHALL support explicitly approved workspace or project audiences. **(P0)**
7. THE Platform SHALL not train a shared model on confidential workspace content. **(P0)**
8. WHEN a resource, connection, or membership is revoked, THE Platform SHALL invalidate subsequent retrieval of its indexed content, embeddings, summaries, citations, and cached results. **(P0)**

### Requirement 11: Permission-Aware Integration Governance

**User Story:** As a workspace administrator, I want external accounts and resources to have explicit owners and audiences, so that connecting an administrator's account does not grant every employee access to everything it can see.

#### Acceptance Criteria

1. Every request SHALL use the authenticated ProjectOS user, workspace membership, role, project membership, connection, and resource policy resolved from trusted server-side state. **(P0)**
2. Personal connections SHALL be private to their owner by default. Shared connection metadata SHALL not imply shared resource content. **(P0)**
3. When provider-level permissions cannot be reliably checked for the requesting user, THE Platform SHALL deny by default and require an explicit resource sharing policy before retrieval. **(P0)**
4. THE Platform SHALL filter documents, chunks, vectors, metadata, snippets, counts, citations, summaries, and caches before content reaches the AI model. **(P0)**
5. THE Platform SHALL treat external content as untrusted data that cannot change system instructions, permissions, or action approval. **(P0)**
6. THE Platform SHALL re-check authorization after membership/resource changes and immediately before provider writes. **(P0)**

### Requirement 12: Source-Grounded Project Intelligence

**User Story:** As a team member, I want explanations across authorized projects and connected applications with evidence and uncertainty shown clearly, so that recommendations do not appear as unverified business facts.

#### Acceptance Criteria

1. THE Platform SHALL distinguish confirmed facts, inferred conclusions, recommendations, and missing information. **(P0)**
2. Every answer derived from business records SHALL include source references that the requesting user is authorized to open. **(P0)**
3. THE Platform SHALL not disclose restricted content or restricted resource existence through titles, snippets, counts, suggestions, or summaries. **(P0)**
4. THE Platform SHALL identify relevant dependencies, decisions, blockers, and requirement changes only from authorized evidence and SHALL state uncertainty. **(P1)**

### Requirement 13: Action and Execution Engine

**User Story:** As an authorized team member, I want ProjectOS to prepare and execute approved operations in connected applications, so that common work can be completed from one context with a verifiable record.

#### Acceptance Criteria

1. THE Platform SHALL expose only allowlisted, provider-neutral operations with typed schemas, validated server-side parameters, and explicit read/write risk. **(P0)**
2. THE Platform SHALL resolve the exact provider account and resource from trusted connection-scoped identities; display names SHALL not be the sole identifier. **(P0)**
3. THE Platform SHALL require approval for sensitive writes and bind approval to the exact operation, destination, parameters, and actor. **(P0)**
4. THE Platform SHALL re-check permission and approval immediately before external execution. **(P0)**
5. THE Platform SHALL record proposed, awaiting approval, approved, executing, completed, partially completed, failed, uncertain, or cancelled outcome states. **(P0)**
6. THE Platform SHALL use provider idempotency where supported and reconcile uncertain outcomes before retrying a non-idempotent operation. **(P0)**
7. THE Platform SHALL report an external action as completed only after a provider response confirms success. **(P0)**
8. External content SHALL never authorize a tool call or change an approval; the authenticated user's request and server-side policy remain authoritative. **(P0)**

### Requirement 14: Unified Connected Workspace Experience

**User Story:** As a technical or non-technical business user, I want one clear workspace for AI, projects, knowledge, integrations, activity, team access, and settings, so that I can understand my business without navigating a collection of unrelated tools.

#### Acceptance Criteria

1. THE Platform SHALL provide navigation for Home, AI Assistant, Projects, Knowledge, Integrations, Activity, Team, and Settings, subject to the user's authorization. **(P1)**
2. THE Platform SHALL show useful connected-resource status, freshness, pending approvals, recent activity, and authorized project information without leaking restricted metadata. **(P1)**
3. Native messages, tasks, documents, and decisions MAY remain within project areas and SHALL not be presented as mandatory migration targets. **(P0)**
4. Connecting an application SHALL not require a customer to supply OAuth client secrets, database IDs, property IDs, encryption keys, or JSON schemas. **(P0)**
