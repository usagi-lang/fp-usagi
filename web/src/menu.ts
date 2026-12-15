export function dropdown(button: HTMLButtonElement, panel: HTMLElement): () => void {
  const toggle = (open: boolean) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  const root = button.parentElement as HTMLElement;
  button.addEventListener('click', () => {
    toggle(Boolean(panel.hidden));
    if (!panel.hidden) panel.querySelector<HTMLElement>('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    toggle(false);
    button.focus();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) toggle(false);
  });
  root.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !root.contains(event.relatedTarget as Node)) toggle(false);
  });
  return () => toggle(false);
}
