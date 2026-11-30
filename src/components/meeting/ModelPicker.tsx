import React, { useEffect, useId, useRef, useState } from "react"
import { Check, ChevronDown } from "lucide-react"

export interface ModelPickerOption {
  provider: "claude" | "groq"
  model: string
  label: string
  note: string
  available: boolean
}

interface ModelPickerProps {
  options: ModelPickerOption[]
  value: string
  onChange: (key: string) => void
  optionKey: (option: ModelPickerOption) => string
  /** "field": full-width form control (start screen). "chip": compact header chip. */
  variant?: "field" | "chip"
  icon?: React.ReactNode
  ariaLabel?: string
}

const GROUPS: { provider: ModelPickerOption["provider"]; label: string }[] = [
  { provider: "claude", label: "Claude (paid)" },
  { provider: "groq", label: "Groq (free)" }
]

/** Tell App's window sizer that an overlay opened or closed (it doesn't change page height). */
const notifyOverlayChanged = () => window.dispatchEvent(new Event("overlay-content-changed"))

/**
 * Model dropdown drawn inside the BrowserWindow. A native <select> on macOS opens an
 * OS-level menu outside the window, which content protection does not hide.
 */
export const ModelPicker: React.FC<ModelPickerProps> = ({
  options,
  value,
  onChange,
  optionKey,
  variant = "field",
  icon,
  ariaLabel = "AI model"
}) => {
  const [open, setOpen] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listId = useId()

  const groups = GROUPS.map((group) => ({
    ...group,
    items: options.filter((option) => option.provider === group.provider)
  })).filter((group) => group.items.length > 0)
  const enabledKeys = groups.flatMap((group) =>
    group.items.filter((option) => option.available).map(optionKey)
  )
  const selected = options.find((option) => optionKey(option) === value)
  const buttonText = selected
    ? variant === "field"
      ? `${selected.label} — ${selected.note}`
      : selected.label
    : "Select model"

  useEffect(() => {
    notifyOverlayChanged()
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [open])

  const openMenu = () => {
    setActiveKey(enabledKeys.includes(value) ? value : enabledKeys[0] ?? null)
    setOpen(true)
  }

  const choose = (key: string) => {
    setOpen(false)
    buttonRef.current?.focus()
    if (key !== value) onChange(key)
  }

  const moveActive = (step: number) => {
    if (enabledKeys.length === 0) return
    const index = activeKey ? enabledKeys.indexOf(activeKey) : -1
    const next = (index + step + enabledKeys.length) % enabledKeys.length
    setActiveKey(enabledKeys[next])
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault()
        openMenu()
      }
      return
    }
    switch (event.key) {
      case "Escape":
        event.preventDefault()
        setOpen(false)
        break
      case "ArrowDown":
        event.preventDefault()
        moveActive(1)
        break
      case "ArrowUp":
        event.preventDefault()
        moveActive(-1)
        break
      case "Enter":
      case " ":
        event.preventDefault()
        if (activeKey) choose(activeKey)
        break
      case "Tab":
        setOpen(false)
        break
    }
  }

  return (
    <div ref={rootRef} className={`model-picker is-${variant}`} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="model-picker-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        {icon}
        <span className="model-picker-value">{buttonText}</span>
        <ChevronDown className={`model-picker-caret ${open ? "is-open" : ""}`} aria-hidden />
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          aria-activedescendant={activeKey ? `${listId}-${activeKey}` : undefined}
          className="model-picker-menu"
        >
          {groups.map((group) => (
            <div key={group.provider} role="group" aria-label={group.label}>
              <div className="model-picker-group">{group.label}</div>
              {group.items.map((option) => {
                const key = optionKey(option)
                const isSelected = key === value
                return (
                  <div
                    key={key}
                    id={`${listId}-${key}`}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={!option.available}
                    className={`model-picker-option${key === activeKey ? " is-active" : ""}${
                      option.available ? "" : " is-disabled"
                    }`}
                    onMouseEnter={() => option.available && setActiveKey(key)}
                    onClick={() => option.available && choose(key)}
                  >
                    <Check className={`model-picker-check ${isSelected ? "" : "is-hidden"}`} aria-hidden />
                    <span className="model-picker-option-text">
                      <span className="model-picker-option-label">
                        {option.label}
                        {option.available ? "" : " (no API key)"}
                      </span>
                      {variant === "field" && <span className="model-picker-option-note">{option.note}</span>}
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default ModelPicker
