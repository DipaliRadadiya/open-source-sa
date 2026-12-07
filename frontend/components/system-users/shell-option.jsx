// One shell in a picker: its name and path, then what it lets the user do.
export function ShellOption({ shell }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 py-0.5 whitespace-normal">
      <span className="flex items-baseline gap-2">
        <span className="font-medium">{shell.title}</span>
        <span className="font-mono text-xs text-muted-foreground">{shell.value}</span>
      </span>
      {shell.description ? (
        <span className="text-xs leading-snug text-muted-foreground">{shell.description}</span>
      ) : null}
    </span>
  );
}
