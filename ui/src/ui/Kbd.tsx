// Un atajo de teclado, en el tono tenue con que lo enseñan el tooltip y los menús (inventory.md, 13).

export function Kbd({ keys, className = "" }: { keys: string; className?: string }) {
  return <kbd className={`font-sans text-sm whitespace-nowrap text-muted-foreground ${className}`}>{keys}</kbd>;
}
