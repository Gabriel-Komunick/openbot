import type { AgentModelId } from "@openbot/contracts/ipc";
type Provider = "codex" | "claude";
export function invitationAccountChanged(account: string | null): void;
export function stopInvitationHost(): void;
export function openInvitationAdmin(options: {
  locale: string;
  account: () => string | null;
  agents: () => { id: string; name: string; provider: Provider; enabled: boolean }[];
  models: () => { id: AgentModelId; name: string; provider: Provider }[];
  create: (name: string, description: string, provider: Provider, model: AgentModelId) => Promise<string>;
  enable: (id: string) => Promise<void>;
}): void;
