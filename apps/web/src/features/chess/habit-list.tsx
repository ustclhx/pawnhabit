import { HABITS } from './habits.ts'

export function HabitList() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(HABITS).map(([key, { name, ask }]) => (
        <li key={key} className="grid content-start gap-2 rounded-lg border bg-card p-4">
          <h3 className="font-semibold text-title">{name}</h3>
          <p className="text-body text-muted-foreground">{ask}</p>
        </li>
      ))}
    </ul>
  )
}
