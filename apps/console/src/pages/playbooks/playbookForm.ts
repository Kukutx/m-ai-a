/** The playbook form as data: what it starts with, what it sends, and how many steps it has. */
import type { Playbook } from "@m-ai-a/protocol";

export interface PlaybookForm {
  name: string;
  title: string;
  description: string;
  instructions: string;
  enabled: boolean;
}

export const newPlaybookForm = (): PlaybookForm => ({ name: "", title: "", description: "", instructions: "", enabled: true });

export const playbookFormOf = (p: Playbook): PlaybookForm => ({ name: p.name, title: p.title, description: p.description, instructions: p.instructions, enabled: p.enabled });

/** The body of POST /playbooks and of PATCH /playbooks/{id} (with `revision`, the one read, when the server gives one). */
export function playbookBody(f: PlaybookForm, revision?: number) {
  return {
    name: f.name.trim(),
    title: f.title.trim(),
    description: f.description.trim(),
    instructions: f.instructions.trim(),
    enabled: f.enabled,
    ...(revision !== undefined ? { revision } : {}),
  };
}

/** The steps' lines that hold something: what the list counts. */
export const stepCount = (instructions: string): number => instructions.split("\n").filter((l) => l.trim()).length;
