import { T } from "./language";
type Input = {
  title: string;
  description: string;
  price: string | number;
  location: string;
  photos: number;
  details: boolean;
};
export function quality({
  title,
  description,
  price,
  location,
  photos,
  details,
}: Input) {
  const checks: [boolean, number, string][] = [
    [title.trim().length >= 15, 15, "Use a descriptive title"],
    [description.trim().length >= 80, 25, "Describe condition and features"],
    [photos >= 3, 25, "Add at least three photos"],
    [Number(price) > 0, 15, "Add a price"],
    [Boolean(location.trim()), 10, "Choose a location"],
    [details, 10, "Complete category details"],
  ];
  const missing = checks.filter(([ok]) => !ok);
  return {
    score: 100 - missing.reduce((n, [, weight]) => n + weight, 0),
    tips: missing.map(([, , tip]) => tip),
  };
}
export function Quality(props: Input) {
  const { score, tips } = quality(props);
  return (
    <details
      open={score < 100}
      className="rounded-2xl border border-[var(--line)] p-3 text-sm"
    >
      <summary className="cursor-pointer font-bold">
        <T>Listing quality</T> · {score}/100
      </summary>
      <div className="my-2 h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
        <div
          className="h-full rounded-full bg-[var(--brand)] transition-all"
          style={{ width: score + "%" }}
        />
      </div>
      <ul className="list-disc space-y-1 ps-4 text-xs text-[var(--muted)]">
        {tips.map((tip) => (
          <li key={tip}>
            <T>{tip}</T>
          </li>
        ))}
      </ul>
    </details>
  );
}
