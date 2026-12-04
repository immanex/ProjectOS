/** Provider-neutral contracts shared by integration adapters and edge handlers. */

export type IntegrationResourceDescriptor = {
  resource_kind: string;
  provider_resource_id: string;
  container_resource_id: string | null;
  display_name: string;
  canonical_url: string | null;
  schema_snapshot: Record<string, unknown>;
};

/**
 * Identity is always provider- and connection-scoped. Provider IDs must never
 * be compared across accounts or adapters.
 */
export type ExternalResourceReference = {
  provider: string;
  connectionId: string;
  resourceKind: string;
  providerResourceId: string;
  containerResourceId: string | null;
};

export type StandardOperation =
  | "search_documents"
  | "retrieve_document"
  | "list_tasks"
  | "create_task"
  | "update_task"
  | "create_calendar_event"
  | "send_message"
  | "find_team_member"
  | "search_project_information";

export type OperationEffect = "read" | "write" | "sensitive_write";
export type ConfirmationPolicy = "none" | "when_sensitive" | "always";
export type IdempotencyPolicy = "provider_key" | "reconcile_before_retry" | "naturally_idempotent";

export type JsonSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
  additionalProperties?: boolean;
  enum?: Array<string | number | boolean>;
  description?: string;
};

export type IntegrationOperationDefinition = {
  name: StandardOperation;
  description: string;
  inputSchema: JsonSchema;
  effect: OperationEffect;
  confirmation: ConfirmationPolicy;
  idempotency: IdempotencyPolicy;
};

export interface IntegrationProviderAdapter {
  readonly provider: string;
  normalizeResource(value: unknown): IntegrationResourceDescriptor | null;
  readonly operations: readonly IntegrationOperationDefinition[];
}
