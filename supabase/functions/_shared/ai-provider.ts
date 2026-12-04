export type AIReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh";

export type AIChatMessage = {
  role: "system" | "user";
  content: string;
};

export type AIProviderRequestConfig = {
  apiKey: string;
  endpoint: string;
  model: string;
  maxOutputTokens: number;
  reasoningEffort?: AIReasoningEffort;
};

export type AIProviderRequestOptions = {
  stream: boolean;
  jsonMode?: boolean;
};

const reasoningEfforts = new Set<AIReasoningEffort>(["none", "low", "medium", "high", "xhigh"]);

export function isAIReasoningEffort(value: unknown): value is AIReasoningEffort {
  return typeof value === "string" && reasoningEfforts.has(value as AIReasoningEffort);
}

export function resolveAIReasoningEffort(model: string, configuredValue?: string): AIReasoningEffort | undefined | null {
  const configured = configuredValue?.trim().toLocaleLowerCase();
  if (configured) return isAIReasoningEffort(configured) ? configured : null;
  return /^gpt-5\.4(?:-|$)/iu.test(model) ? "medium" : undefined;
}

function usesAzureApiKeyHeader(endpoint: string) {
  const hostname = new URL(endpoint).hostname.toLocaleLowerCase();
  return hostname.endsWith(".azure.com")
    || hostname.endsWith(".azure.us")
    || hostname.endsWith(".azure.cn")
    || hostname.endsWith(".azure.de");
}

export function buildAIProviderRequest(
  provider: AIProviderRequestConfig,
  messages: AIChatMessage[],
  options: AIProviderRequestOptions,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: options.stream ? "text/event-stream" : "application/json",
  };
  if (usesAzureApiKeyHeader(provider.endpoint)) {
    headers["api-key"] = provider.apiKey;
  } else {
    headers.Authorization = `Bearer ${provider.apiKey}`;
  }

  const body = {
    model: provider.model,
    stream: options.stream,
    max_completion_tokens: provider.maxOutputTokens,
    ...(provider.reasoningEffort ? { reasoning_effort: provider.reasoningEffort } : {}),
    ...(options.jsonMode ? { response_format: { type: "json_object" } } : {}),
    messages,
  };
  return { headers, body: JSON.stringify(body) };
}
