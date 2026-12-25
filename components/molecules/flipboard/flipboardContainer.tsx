

"use client";

import { useId, useState } from "react";
import { Flipboard } from "./flipboard";
import { RefreshCcw } from "lucide-react";
import { RangeRow } from "@/app/sandbox/prototypes/core-input/_components/lab-panel";
import { Input } from "@/components/third-party/ui/input";

export function FlipboardContainer() {
  const targetInputId = useId();
  const [animationKey, setAnimationKey] = useState(0);
  const [durationMs, setDurationMs] = useState(2800);
  const [nextTargetNumber, setNextTargetNumber] = useState(0);
  const [targetNumber, setTargetNumber] = useState(70);

  function restartAnimation() {
    setAnimationKey((key) => key + 1);
  }

  return (
    <div className="max-w-xs flex flex-col items-center gap-stack-md p-stack-md">
      <div>
        <Flipboard
          key={`${animationKey}:${targetNumber}`}
          durationMs={durationMs}
          targetNumber={targetNumber}
        />
      </div>
      <div className="w-full max-w-xs grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-inline-md gap-y-stack-xs [&>:is(div,input)]:col-start-2">
        <button
          type="button"
          onClick={restartAnimation}
          aria-label="Restart animation"
          className="col-start-1 row-start-2"
        >
          <RefreshCcw size={14} />
        </button>
        <RangeRow
          unwrapped
          label="Animation duration"
          value={durationMs}
          min={500}
          max={5000}
          step={100}
          format={(value) => `${value / 1000} s`}
          onChange={setDurationMs}
        />
        <label
          className="col-start-3 row-start-1 row-span-2 grid w-24 grid-rows-subgrid items-center text-xs"
          htmlFor={targetInputId}
        >
          <span>Target number</span>
          <Input
            id={targetInputId}
            className="appearance-[textfield] border-transparent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            type="number"
            step={1}
            defaultValue={targetNumber}
            onChange={(event) => {
              const value = event.currentTarget.valueAsNumber;

              if (Number.isSafeInteger(value)) setNextTargetNumber(value);
            }}
            onBlur={(event) => {
              if (!Number.isSafeInteger(event.currentTarget.valueAsNumber)) {
                event.currentTarget.value = String(targetNumber);
              }
              setTargetNumber(nextTargetNumber);
            }}
          />
        </label>
      </div>
    </div>
  )
}
