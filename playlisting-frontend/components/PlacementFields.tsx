/**
 * PlacementFields — "Position", "Stay for" and "Add", one under the other.
 *
 * Used once for all playlists, or for the one playlist being edited, so it holds
 * no settings of its own: the dialog owns them and this reports changes. Every
 * setting has the same shape (label, control, one line saying what will happen),
 * and that line turns into the error when there is one, so nothing moves.
 */

"use client";

import { useId, useState } from "react";
import SegmentedControl from "@/components/ui/SegmentedControl";
import {
  formatMoment,
  placementTimes,
  switchToLater,
  toDateAndTime,
  validateSettings,
  type PlacementSettings,
  type SettingsErrors,
  type StayUnit,
} from "@/utils/scheduleForm";

// max-sm: finger-sized, and 16px text because iOS zooms in on anything smaller.
const INPUT =
  "h-9 rounded-lg border border-border-strong bg-surface px-2.5 text-sm text-foreground transition-colors focus-visible:border-accent focus-visible:outline-offset-0 aria-invalid:border-danger max-sm:h-11 max-sm:text-base";
const LABEL = "block text-xs font-medium text-foreground";
const CONTROL =
  "mt-1.5 flex min-h-9 items-center gap-2 max-sm:min-h-11 max-sm:[&_[role=radio]]:min-h-10 max-sm:[&_[role=radio]]:px-4";

interface PlacementFieldsProps {
  settings: PlacementSettings;
  onChange: (settings: PlacementSettings) => void;
  now: Date;
}

export default function PlacementFields({
  settings,
  onChange,
  now,
}: PlacementFieldsProps) {
  const id = useId();
  const [focused, setFocused] = useState<keyof SettingsErrors | null>(null);

  const errors = validateSettings(settings, now);
  const removeAt = placementTimes(settings, now)?.removeAt;
  const set = (patch: Partial<PlacementSettings>) =>
    onChange({ ...settings, ...patch });

  // An emptied field is usually about to be filled again. Wait until the user
  // leaves it before calling that a mistake.
  const visibleError = (field: keyof SettingsErrors, value: string) =>
    focused === field && value === "" ? undefined : errors[field];

  /** Everything an input needs to show, announce and time its error. */
  const fieldProps = (field: keyof SettingsErrors, value: string) => ({
    value,
    "aria-invalid": visibleError(field, value) ? true : undefined,
    "aria-describedby": `${id}-${field === "date" || field === "time" ? "add" : field}-note`,
    onFocus: () => setFocused(field),
    onBlur: () => setFocused(null),
  });

  const positionError =
    settings.positionMode === "number"
      ? visibleError("position", settings.position)
      : undefined;
  const stayError = visibleError("stay", settings.stayAmount);
  const dateError = visibleError("date", settings.addDate);
  const timeError = visibleError("time", settings.addTime);

  return (
    <div className="space-y-4">
      <div>
        <p className={LABEL}>Position</p>
        <div className={CONTROL}>
          <SegmentedControl
            label="Position"
            options={[
              { value: "top", label: "Top" },
              { value: "number", label: "Number" },
            ]}
            value={settings.positionMode}
            onChange={(positionMode) => set({ positionMode })}
          />
          {settings.positionMode === "number" && (
            <input
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              aria-label="Position number"
              {...fieldProps("position", settings.position)}
              onChange={(e) => set({ position: e.target.value })}
              className={`${INPUT} w-20`}
            />
          )}
        </div>
        <Note id={`${id}-position-note`} error={positionError}>
          {settings.positionMode === "top"
            ? "First in the playlist"
            : "Goes last if the playlist is shorter"}
        </Note>
      </div>

      <div>
        <label htmlFor={`${id}-stay`} className={LABEL}>
          Stay for
        </label>
        <div className={CONTROL}>
          <input
            id={`${id}-stay`}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            {...fieldProps("stay", settings.stayAmount)}
            onChange={(e) => set({ stayAmount: e.target.value })}
            className={`${INPUT} w-20`}
          />
          <select
            aria-label="Unit of time to stay"
            value={settings.stayUnit}
            onChange={(e) => set({ stayUnit: e.target.value as StayUnit })}
            className={`${INPUT} w-28 cursor-pointer`}
          >
            <option value="minutes">minutes</option>
            <option value="hours">hours</option>
            <option value="days">days</option>
          </select>
        </div>
        <Note id={`${id}-stay-note`} error={stayError}>
          {removeAt && `Until ${formatMoment(removeAt, now)}`}
        </Note>
      </div>

      {/* As tall as "Later" needs, so switching to it moves nothing. */}
      <div className="sm:min-h-[7.625rem]">
        <p className={LABEL}>Add</p>
        <div className={CONTROL}>
          <SegmentedControl
            label="When to add"
            options={[
              { value: "now", label: "Now" },
              { value: "later", label: "Later" },
            ]}
            value={settings.addMode}
            onChange={(addMode) =>
              onChange(
                addMode === "now"
                  ? { ...settings, addMode }
                  : switchToLater(settings, new Date())
              )
            }
          />
        </div>
        {settings.addMode === "later" && (
          // Unfolds from zero height, for the narrow layout, where no space is
          // reserved. The padding keeps focus rings from being clipped.
          <div className="-mx-1 mt-0.5 -mb-1 grid grid-rows-[1fr] transition-[grid-template-rows] duration-200 starting:grid-rows-[0fr]">
            <div className="min-h-0 overflow-hidden px-1">
              {/* "on … at …" doubles as the visible labels. */}
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 py-1 text-xs text-muted sm:grid-cols-[auto_minmax(0,1.25fr)_auto_minmax(0,1fr)]">
                <label htmlFor={`${id}-date`}>
                  on<span className="sr-only"> date</span>
                </label>
                <input
                  id={`${id}-date`}
                  type="date"
                  min={toDateAndTime(now).date}
                  {...fieldProps("date", settings.addDate)}
                  onChange={(e) => set({ addDate: e.target.value })}
                  className={`${INPUT} w-full`}
                />
                <label htmlFor={`${id}-time`}>
                  at<span className="sr-only"> time</span>
                </label>
                <input
                  id={`${id}-time`}
                  type="time"
                  {...fieldProps("time", settings.addTime)}
                  onChange={(e) => set({ addTime: e.target.value })}
                  className={`${INPUT} w-full`}
                />
              </div>
            </div>
          </div>
        )}
        {/* One line for both: at most one of them is wrong at a time. */}
        <Note id={`${id}-add-note`} error={dateError ?? timeError}>
          {settings.addMode === "now"
            ? "Starts in 30 seconds, so you can undo"
            : "Added within about a minute of this time"}
        </Note>
      </div>
    </div>
  );
}

/** The line under a control: what will happen, or what is wrong. */
function Note({
  id,
  error,
  children,
}: {
  id: string;
  error?: string;
  children?: React.ReactNode;
}) {
  return (
    <p
      id={id}
      // The key swaps the element, which is what makes role="alert" announce.
      key={error ? "error" : "note"}
      role={error ? "alert" : undefined}
      className={`mt-1.5 min-h-4 text-xs ${error ? "text-danger" : "text-muted"}`}
    >
      {error ?? children}
    </p>
  );
}
