import React, { useEffect, useState } from "react";
import { STACK_PRESETS, applyStackPreset, type StackProfile } from "../../lib/stackProfile";

interface StackProfileEditorProps {
  profile: StackProfile;
  onChange: (next: StackProfile) => void;
  /** "light" on the start screen, "dark" inside the live meeting's glass panel. */
  tone?: "light" | "dark";
}

const TONES = {
  light: {
    label: "text-slate-700",
    hint: "text-slate-500",
    input:
      "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
  },
  dark: {
    label: "text-slate-200",
    hint: "text-slate-400",
    input:
      "rounded-md border border-white/15 bg-black/30 px-2 py-1 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-white/30"
  }
} as const;

/**
 * Edits the default language/framework, daily tools and a citable project. Answers use these
 * only when the question leaves them open, so this never blocks "do it in Python".
 */
export const StackProfileEditor: React.FC<StackProfileEditorProps> = ({ profile, onChange, tone = "light" }) => {
  const styles = TONES[tone];
  // Tools are edited as free text and split on commas, so typing "Kafka, " keeps the comma.
  const [toolsDraft, setToolsDraft] = useState(profile.tools.join(", "));
  const [showProject, setShowProject] = useState(false);

  useEffect(() => {
    setToolsDraft(profile.tools.join(", "));
    // Only resync when a preset replaces the list, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.presetId]);

  // Field edits keep the preset id: the preset is just where the values started from.
  const update = (patch: Partial<StackProfile>) => onChange({ ...profile, ...patch });

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className={`flex items-center gap-2 font-semibold ${styles.label}`}>
          <input
            type="checkbox"
            checked={profile.enabled}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
          Use my stack in answers
        </label>
        <select
          value={STACK_PRESETS.some((preset) => preset.id === profile.presetId) ? profile.presetId : "custom"}
          onChange={(event) => onChange(applyStackPreset(profile, event.target.value))}
          disabled={!profile.enabled}
          className={styles.input}
        >
          {STACK_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      {profile.enabled && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className={styles.label}>Default language</span>
              <input
                value={profile.language}
                onChange={(event) => update({ language: event.target.value })}
                placeholder="e.g. Java"
                className={styles.input}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={styles.label}>Default framework</span>
              <input
                value={profile.framework}
                onChange={(event) => update({ framework: event.target.value })}
                placeholder="e.g. Spring Boot"
                className={styles.input}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className={styles.label}>Tools you use (comma separated)</span>
            <input
              value={toolsDraft}
              onChange={(event) => {
                setToolsDraft(event.target.value);
                update({
                  tools: event.target.value
                    .split(",")
                    .map((tool) => tool.trim())
                    .filter(Boolean)
                });
              }}
              placeholder="Kafka, Hibernate, Docker, Redis"
              className={styles.input}
            />
          </label>

          <div>
            <button
              type="button"
              onClick={() => setShowProject(!showProject)}
              className={`font-semibold underline-offset-2 hover:underline ${styles.label}`}
            >
              {showProject ? "▾" : "▸"} Project to cite
              {profile.projectName ? `: ${profile.projectName}` : ""}
            </button>
            {showProject && (
              <div className="mt-1.5 space-y-1.5">
                <input
                  value={profile.projectName}
                  onChange={(event) => update({ projectName: event.target.value })}
                  placeholder="Project name"
                  className={`w-full ${styles.input}`}
                />
                <textarea
                  value={profile.projectContext}
                  onChange={(event) => update({ projectContext: event.target.value })}
                  rows={6}
                  placeholder="What it does, key design decisions, tools, and trade-offs you can talk about."
                  className={`w-full resize-y font-mono text-[11px] leading-snug ${styles.input}`}
                />
              </div>
            )}
          </div>

          <p className={`text-[11px] ${styles.hint}`}>
            Used as a default only. If a question names another language or tool, that wins. The project is cited
            only when it fits.
          </p>
        </>
      )}
    </div>
  );
};
