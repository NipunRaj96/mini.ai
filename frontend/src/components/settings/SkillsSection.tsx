import { useEffect, useId, useState } from 'react'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { ApiError } from '../../lib/api'
import { createSkill, deleteSkill, listSkills, updateSkill, type Skill, type SkillInput } from '../../lib/skills'
import { bannerClasses, deleteButtonClasses, fieldLabelClasses, inputClasses, textButtonClasses } from './styles'

const EMPTY: SkillInput = { name: '', description: '', instructions: '' }

const TEMPLATES: SkillInput[] = [
  {
    name: 'brief',
    description: 'Short answers: three bullet points at most.',
    instructions:
      'Answer in at most 3 short bullet points. Lead with the most important point. ' +
      'Skip introductions, caveats and summaries unless I ask for them.',
  },
  {
    name: 'explain-like-im-new',
    description: 'Plain-language explanations with an everyday analogy.',
    instructions:
      "Explain things as if I'm completely new to the topic. Use plain everyday words, define any " +
      'term you have to use, and include one simple real-world analogy. Keep it short and friendly.',
  },
]

/** Turns whatever is typed into a valid /command: lowercase letters, digits and hyphens. */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 64)
}

function SkillForm({
  initial,
  submitLabel,
  showTemplates = false,
  onSubmit,
  onCancel,
}: {
  initial: SkillInput
  submitLabel: string
  showTemplates?: boolean
  onSubmit: (values: SkillInput) => Promise<void>
  onCancel?: () => void
}) {
  const [values, setValues] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const instructionsId = useId()

  function set(field: keyof SkillInput, value: string) {
    setValues((v) => ({ ...v, [field]: value }))
    if (field === 'name') setNameError(null)
  }

  async function handleSubmit() {
    setSaving(true)
    setNameError(null)
    setError(null)
    const name = values.name.replace(/-+$/, '')
    try {
      await onSubmit({ ...values, name })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setNameError(`You already have a skill called /${name}. Pick a different name.`)
      } else if (err instanceof ApiError && err.errors[0]?.field === 'name') {
        setNameError(err.message.replace(/^Value error, /, ''))
      } else {
        setError(err instanceof ApiError ? err.message : 'Failed to save skill. Please try again.')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface p-4">
      {showTemplates && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-body text-xs text-on-surface-mid">Start from an example:</span>
          {TEMPLATES.map((t) => (
            <Button key={t.name} variant="secondary" className="px-3 py-1 font-mono text-xs" onClick={() => setValues(t)}>
              /{t.name}
            </Button>
          ))}
        </div>
      )}
      <div>
        <Input
          label="Name"
          value={values.name}
          maxLength={64}
          placeholder="e.g. weekly-report"
          error={nameError ?? undefined}
          onChange={(e) => set('name', slugify(e.target.value))}
        />
        <p className="mt-1.5 font-body text-xs text-on-surface-mid">
          Type <span className="font-mono text-on-surface">/{values.name || 'your-name'}</span> in chat to use it.
        </p>
      </div>
      <Input
        label="Description"
        value={values.description}
        maxLength={300}
        placeholder="What it does, in one line"
        onChange={(e) => set('description', e.target.value)}
      />
      <div>
        <label htmlFor={instructionsId} className={fieldLabelClasses}>
          Instructions
        </label>
        <textarea
          id={instructionsId}
          rows={5}
          maxLength={20000}
          value={values.instructions}
          placeholder="Tell the model exactly how to respond when this skill is used."
          onChange={(e) => set('instructions', e.target.value)}
          className={`${inputClasses} resize-y placeholder:text-on-surface-low`}
        />
      </div>
      {error && (
        <p role="alert" className="font-body text-xs text-error">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button
          onClick={() => void handleSubmit()}
          disabled={!values.name || !values.description.trim() || !values.instructions.trim()}
          loading={saving}
        >
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  )
}

export function SkillsSection() {
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  useEffect(() => {
    listSkills()
      .then(setSkills)
      .catch(() => setSkills([]))
  }, [])

  async function handleCreate(values: SkillInput) {
    const created = await createSkill(values)
    setSkills((prev) => [...(prev ?? []), created])
    setFormOpen(false)
  }

  async function handleUpdate(id: string, values: SkillInput) {
    const updated = await updateSkill(id, values)
    setSkills((prev) => (prev ?? []).map((s) => (s.id === id ? updated : s)))
    setEditingId(null)
  }

  async function handleDelete(skill: Skill) {
    if (!window.confirm(`Delete /${skill.name}? This can't be undone.`)) return
    setListError(null)
    try {
      await deleteSkill(skill.id)
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to delete skill. Please try again.')
      return
    }
    setSkills((prev) => (prev ?? []).filter((s) => s.id !== skill.id))
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[15px] font-medium text-on-surface">Skills</h2>
        <Button variant="secondary" onClick={() => setFormOpen((v) => !v)}>
          + Add Skill
        </Button>
      </div>

      <p className="mb-3 font-body text-sm text-on-surface-mid">
        Reusable instructions. Type /name in chat to apply one, or attach skills to an agent.
      </p>

      {listError && (
        <p role="alert" className={bannerClasses}>
          {listError}
        </p>
      )}

      {formOpen && (
        <div className="mb-4">
          <SkillForm initial={EMPTY} submitLabel="Add" showTemplates onSubmit={handleCreate} />
        </div>
      )}

      {skills === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : skills.length === 0 ? (
        <p className="font-body text-sm text-on-surface-mid">No skills yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {skills.map((s) => (
            <li key={s.id} className="flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="shrink-0 font-mono text-sm text-on-surface">/{s.name}</span>
                  <span className="min-w-0 truncate font-body text-xs text-on-surface-mid">{s.description}</span>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    aria-expanded={editingId === s.id}
                    aria-label={`Edit /${s.name}`}
                    onClick={() => setEditingId((id) => (id === s.id ? null : s.id))}
                    className={textButtonClasses}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete /${s.name}`}
                    onClick={() => void handleDelete(s)}
                    className={deleteButtonClasses}
                  >
                    ×
                  </button>
                </div>
              </div>
              {editingId === s.id && (
                <SkillForm
                  initial={{ name: s.name, description: s.description, instructions: s.instructions }}
                  submitLabel="Save"
                  onSubmit={(values) => handleUpdate(s.id, values)}
                  onCancel={() => setEditingId(null)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
