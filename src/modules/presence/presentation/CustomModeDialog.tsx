import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { errorMessage } from "../../../kernel/errors";
import type { CustomActivityMode, CustomModeIcon } from "../domain/ActivityMode";
import { customModeColors, customModeIconOptions, customModeIcons, modeOnColor } from "./modes";
import { useCreateCustomMode } from "./useCustomModes";
import { t } from "../../../kernel/i18n";

export function CustomModeDialog({ open, onOpenChange, onCreated }: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCreated?(mode: CustomActivityMode): void;
}) {
  const create = useCreateCustomMode();
  const [label, setLabel] = useState("");
  const [icon, setIcon] = useState<CustomModeIcon>("sparkles");
  const [color, setColor] = useState<string>(customModeColors[0]);
  useEffect(() => { if (open) { setLabel(""); setIcon("sparkles"); setColor(customModeColors[0]); create.reset(); } }, [open]);

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate({ label: label.trim(), icon, color }, { onSuccess: mode => { onCreated?.(mode); onOpenChange(false); } });
  }

  const Icon = customModeIcons[icon];
  return <DialogPanel open={open} onOpenChange={onOpenChange} busy={create.isPending} size="sm" title={t("Tạo mode riêng")}
    description={t("Đặt tên và chọn một biểu tượng. Bạn bè sẽ thấy mode này khi bạn bật nó.")}>
    <form onSubmit={submit} className="space-y-4">
      <label className="block text-sm font-semibold">{t("Tên mode")}
        <input data-dialog-initial-focus className="field mt-1 w-full" value={label} maxLength={28} required
          onChange={event => setLabel(event.target.value)} placeholder={t("Ví dụ: Đi dạo")}/>
      </label>
      <fieldset>
        <legend className="text-sm font-semibold">{t("Biểu tượng")}</legend>
        <div className="mt-2 grid grid-cols-5 gap-1.5 sm:grid-cols-6 sm:gap-2">
          {customModeIconOptions.map(option => {
            const OptionIcon = customModeIcons[option.id];
            return <button key={option.id} type="button" aria-label={option.label} aria-pressed={icon === option.id}
              title={option.label} onClick={() => setIcon(option.id)} className={`pressable grid min-h-11 place-items-center rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${icon === option.id ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)] text-[var(--muted)]"}`}>
              <OptionIcon size={20} aria-hidden="true" />
            </button>;
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">{t("Màu sắc")}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {customModeColors.map(option => <button key={option} type="button" aria-label={t("Chọn màu {0}", option)} aria-pressed={color === option}
            onClick={() => setColor(option)} className={`pressable grid size-11 place-items-center rounded-full ring-offset-2 ring-offset-[var(--surface)] ${color === option ? "ring-2 ring-[var(--ink)]" : ""}`} style={{ background: option, color: modeOnColor(option) }}>
            {color === option && <Icon size={17} aria-hidden="true" />}
          </button>)}
        </div>
      </fieldset>
      {create.error && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(create.error, t("Chưa tạo được mode. Hãy thử lại."))}</p>}
      <Button type="submit" variant="secondary" disabled={create.isPending || !label.trim()} className="w-full">
        <Icon size={18} aria-hidden="true" />{create.isPending ? t("Đang tạo…") : t("Tạo mode")}
      </Button>
    </form>
  </DialogPanel>;
}
