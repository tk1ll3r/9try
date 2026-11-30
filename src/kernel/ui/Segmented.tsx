/** One choice among a few, as a row of pills with a sliding mark under the chosen one. */
export function Segmented<Value extends string>({ label, value, options, onChange, className = "" }: {
  label: string; value: Value; options: readonly { value: Value; label: string }[]; onChange: (value: Value) => void; className?: string;
}) {
  const index = Math.max(0, options.findIndex(option => option.value === value));
  return <div role="radiogroup" aria-label={label} className={`relative grid rounded-full border border-[var(--border)] bg-[var(--soft)] p-1 ${className}`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
    <span aria-hidden className="absolute bottom-1 left-1 top-1 rounded-full bg-[var(--surface)] shadow-[var(--e1)] transition-transform duration-300 ease-[var(--spring-snappy)]"
      style={{ width: `calc((100% - .5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }} />
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}
      className={`relative min-h-11 rounded-full px-2 text-sm font-semibold transition-colors ${option.value === value ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}>{option.label}</button>)}
  </div>;
}
