// The home page. It moves through the example and nothing else: the figures were calculated by the
// build, and nothing here can reach Hevy or store anything.
// Hevy sends whoever connected from /race back here, because sign-in only returns to two pages.
if (new URLSearchParams(location.search).has('connect')) location.replace(`/race${location.search}`);

const steps = [...document.querySelectorAll<HTMLElement>('[data-step]')];
const back = document.getElementById('demoBack') as HTMLButtonElement, next = document.getElementById('demoNext') as HTMLButtonElement;
let at = 0;
function show(move = true) {
  steps.forEach((s, i) => { s.hidden = i !== at; });
  back.disabled = at === 0;
  next.textContent = at === steps.length - 1 ? 'Start again' : 'Next';
  if (!move) return;
  const title = steps[at]!.querySelector<HTMLElement>('h3')!;
  title.focus({ preventScroll: true }); document.getElementById('demo')!.scrollIntoView();
}
back.onclick = () => { at = Math.max(0, at - 1); show(); };
next.onclick = () => { at = (at + 1) % steps.length; show(); };
document.getElementById('demoPads')!.hidden = false;
show(false);
