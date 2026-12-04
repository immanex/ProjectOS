import type { IntegrationProviderAdapter } from "./contracts.ts";

/** A small registry keeps provider discovery independent of adapter packages. */
export class IntegrationProviderRegistry {
  readonly #adapters = new Map<string, IntegrationProviderAdapter>();

  register(adapter: IntegrationProviderAdapter) {
    const provider = adapter.provider.trim().toLocaleLowerCase();
    if (!provider || provider.length > 80) throw new Error("INVALID_INTEGRATION_PROVIDER");
    if (this.#adapters.has(provider)) throw new Error("INTEGRATION_PROVIDER_ALREADY_REGISTERED");
    this.#adapters.set(provider, adapter);
  }

  get(provider: string) {
    return this.#adapters.get(provider.trim().toLocaleLowerCase()) ?? null;
  }

  require(provider: string) {
    const adapter = this.get(provider);
    if (!adapter) throw new Error("INTEGRATION_PROVIDER_NOT_REGISTERED");
    return adapter;
  }

  list() {
    return [...this.#adapters.keys()].sort();
  }
}
