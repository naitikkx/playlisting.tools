/**
 * AlertSettingsDialog — edit when a day's growth counts as a spike.
 */

"use client";

import { useRef, useState } from "react";
import Dialog from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { useInsights } from "@/stores/insightsStore";
import { DEFAULT_THRESHOLDS } from "@/utils/insights";
import { saveSpikeThresholds } from "@/utils/insightsActions";

// The server checks the same limits. Checking here too gives the message next
// to the field, before anything is sent.
function multiplierError(text: string): string | null {
  const value = Number(text);
  return text.trim() !== "" && value >= 1 && value <= 1000
    ? null
    : "Enter a number from 1 to 1,000.";
}

function minFollowersError(text: string): string | null {
  const value = Number(text);
  return text.trim() !== "" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 10_000_000
    ? null
    : "Enter a whole number from 0 to 10,000,000.";
}

interface NumberFieldProps {
  id: string;
  label: string;
  help: string;
  inputMode: "decimal" | "numeric";
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
}

function NumberField({
  id,
  label,
  help,
  inputMode,
  value,
  onChange,
  onBlur,
  error,
  inputRef,
}: NumberFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <p id={`${id}-help`} className="mt-0.5 text-xs text-muted">
        {help}
      </p>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error !== null}
        aria-describedby={`${id}-help ${id}-error`}
        className={`mt-2 w-full rounded-lg border bg-background px-3 py-2 text-sm transition-colors ${
          error ? "border-danger" : "border-border-strong"
        }`}
      />
      <p id={`${id}-error`} aria-live="polite" className="text-xs text-danger">
        {error && <span className="mt-1.5 block">{error}</span>}
      </p>
    </div>
  );
}

interface AlertSettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function AlertSettingsDialog({ open, onClose }: AlertSettingsDialogProps) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={open}
      // Stay open while saving, so an error still has somewhere to show.
      onClose={() => !saving && onClose()}
      title="Alert settings"
      description="A playlist is flagged when today or yesterday passes both limits."
      closeOnBackdrop={false}
    >
      {/* Mounted only while open, so it always starts from the saved values. */}
      <SettingsForm saving={saving} setSaving={setSaving} onClose={onClose} />
    </Dialog>
  );
}

function SettingsForm({
  saving,
  setSaving,
  onClose,
}: {
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { thresholds, setThresholds } = useInsights();
  const [multiplier, setMultiplier] = useState(String(thresholds.multiplier));
  const [minFollowers, setMinFollowers] = useState(String(thresholds.minFollowers));
  // A field shows its error once the user has left it, not while they type.
  const [touched, setTouched] = useState({ multiplier: false, minFollowers: false });
  const [saveError, setSaveError] = useState<string | null>(null);
  const multiplierRef = useRef<HTMLInputElement>(null);
  const minFollowersRef = useRef<HTMLInputElement>(null);

  const errors = {
    multiplier: multiplierError(multiplier),
    minFollowers: minFollowersError(minFollowers),
  };

  function resetToDefaults() {
    setMultiplier(String(DEFAULT_THRESHOLDS.multiplier));
    setMinFollowers(String(DEFAULT_THRESHOLDS.minFollowers));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setTouched({ multiplier: true, minFollowers: true });
    if (errors.multiplier) return multiplierRef.current?.focus();
    if (errors.minFollowers) return minFollowersRef.current?.focus();

    const next = {
      multiplier: Number(multiplier),
      minFollowers: Number(minFollowers),
    };
    setSaving(true);
    setSaveError(null);
    try {
      await saveSpikeThresholds(next);
      setThresholds(next);
      toast({ title: "Alert settings saved", tone: "success" });
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Couldn't save the alert settings"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      <NumberField
        id="spike-multiplier"
        label="Times the usual daily growth"
        help="How many times bigger than the previous 7-day average a day must be."
        inputMode="decimal"
        value={multiplier}
        onChange={setMultiplier}
        onBlur={() => setTouched((t) => ({ ...t, multiplier: true }))}
        error={touched.multiplier ? errors.multiplier : null}
        inputRef={multiplierRef}
      />
      <NumberField
        id="spike-min-followers"
        label="Minimum new followers in a day"
        help="Smaller gains are ignored, so tiny playlists don't raise alerts."
        inputMode="numeric"
        value={minFollowers}
        onChange={setMinFollowers}
        onBlur={() => setTouched((t) => ({ ...t, minFollowers: true }))}
        error={touched.minFollowers ? errors.minFollowers : null}
        inputRef={minFollowersRef}
      />

      {saveError && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
          {saveError}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={resetToDefaults}
          disabled={saving}
          className="-ml-2 rounded-lg px-2 py-2 text-xs font-medium text-muted transition-colors hover:text-foreground disabled:opacity-50 cursor-pointer disabled:cursor-default"
        >
          Reset to defaults
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg bg-raised px-3 py-2 text-xs font-medium transition-colors hover:bg-raised-hover disabled:opacity-50 cursor-pointer disabled:cursor-default"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-solid transition-colors hover:bg-accent-hover disabled:opacity-50 cursor-pointer disabled:cursor-default"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </form>
  );
}
