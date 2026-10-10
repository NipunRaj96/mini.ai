/**
 * Skills API: reusable instruction blocks a user applies with /name in chat
 * or attaches to an agent. Thin apiFetch wrappers, mirroring mcpServers.ts.
 */
import { apiFetch } from './api'

export interface Skill {
  id: string
  name: string
  description: string
  instructions: string
  created_at: string
  updated_at: string
}

export type SkillInput = Pick<Skill, 'name' | 'description' | 'instructions'>

export function listSkills(): Promise<Skill[]> {
  return apiFetch<Skill[]>('/api/v1/skills')
}

export function createSkill(input: SkillInput): Promise<Skill> {
  return apiFetch<Skill>('/api/v1/skills', { method: 'POST', body: JSON.stringify(input) })
}

export function updateSkill(id: string, updates: Partial<SkillInput>): Promise<Skill> {
  return apiFetch<Skill>(`/api/v1/skills/${id}`, { method: 'PATCH', body: JSON.stringify(updates) })
}

export function deleteSkill(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/skills/${id}`, { method: 'DELETE' })
}
