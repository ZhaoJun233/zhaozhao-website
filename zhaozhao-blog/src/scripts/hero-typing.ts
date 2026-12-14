type TypingState = {
  phrases: string[][];
  phraseIndex: number;
  characterIndex: number;
  deleting: boolean;
  offscreen: boolean;
  timer?: number;
};

const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const targetStates = new Map<HTMLElement, TypingState>();
let heroObserver: IntersectionObserver | undefined;

function readPhrases(target: HTMLElement): string[][] {
  try {
    const value = JSON.parse(target.dataset.phrases ?? "[]");
    return Array.isArray(value) && value.every((phrase) => typeof phrase === "string")
      ? value.filter(Boolean).map((phrase) => Array.from(phrase))
      : [];
  } catch {
    return [];
  }
}

function clearTimer(state: TypingState): void {
  if (state.timer !== undefined) {
    window.clearTimeout(state.timer);
    state.timer = undefined;
  }
}

function schedule(target: HTMLElement, delay: number): void {
  const state = targetStates.get(target);
  if (!state || state.offscreen || document.hidden || motionPreference.matches) return;

  clearTimer(state);
  state.timer = window.setTimeout(() => typeNext(target), delay);
}

function typeNext(target: HTMLElement): void {
  const state = targetStates.get(target);
  if (
    !state ||
    state.phrases.length === 0 ||
    state.offscreen ||
    document.hidden ||
    motionPreference.matches
  )
    return;

  const phrase = state.phrases[state.phraseIndex] ?? state.phrases[0];
  state.characterIndex += state.deleting ? -1 : 1;
  target.textContent = phrase.slice(0, state.characterIndex).join("");

  if (!state.deleting && state.characterIndex >= phrase.length) {
    state.deleting = true;
    schedule(target, 1900);
    return;
  }

  if (state.deleting && state.characterIndex <= 0) {
    state.deleting = false;
    state.phraseIndex = (state.phraseIndex + 1) % state.phrases.length;
    schedule(target, 420);
    return;
  }

  schedule(target, state.deleting ? 42 : 88);
}

function setMotionState(): void {
  const paused = document.hidden || motionPreference.matches;
  document.documentElement.toggleAttribute("data-motion-paused", paused);

  for (const [target, state] of targetStates) {
    if (!target.isConnected) {
      clearTimer(state);
      targetStates.delete(target);
      continue;
    }
    if (state.phrases.length === 0) continue;

    clearTimer(state);
    if (motionPreference.matches) {
      state.phraseIndex = 0;
      state.characterIndex = state.phrases[0].length;
      state.deleting = false;
      target.textContent = state.phrases[0].join("");
    } else if (!document.hidden && !state.offscreen) {
      schedule(target, 650);
    }
  }
}

function initializeTypingTargets(): void {
  heroObserver?.disconnect();
  heroObserver = undefined;

  const observedHeroes = new Map<HTMLElement, HTMLElement[]>();

  document.querySelectorAll<HTMLElement>("[data-hero-typing]").forEach((target) => {
    if (!targetStates.has(target)) {
      const phrases = readPhrases(target);
      if (phrases.length === 0) return;
      targetStates.set(target, {
        phrases,
        phraseIndex: 0,
        characterIndex: phrases[0].length,
        deleting: true,
        offscreen: false,
      });
    }
    const hero = target.closest<HTMLElement>("[data-home-hero]") ?? target;
    const list = observedHeroes.get(hero) ?? [];
    list.push(target);
    observedHeroes.set(hero, list);
  });

  if (observedHeroes.size > 0 && "IntersectionObserver" in window) {
    heroObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const hero = entry.target as HTMLElement;
          const offscreen = !entry.isIntersecting;
          if (hero.hasAttribute("data-home-hero")) {
            hero.dataset.offscreen = String(offscreen);
          }
          const targets = observedHeroes.get(hero) ?? [];
          for (const target of targets) {
            const state = targetStates.get(target);
            if (!state) continue;
            state.offscreen = offscreen;
            if (offscreen) {
              clearTimer(state);
            } else if (!document.hidden && !motionPreference.matches && state.timer === undefined) {
              schedule(target, 450);
            }
          }
        }
      },
      { threshold: 0 },
    );
    for (const hero of observedHeroes.keys()) heroObserver.observe(hero);
  }

  setMotionState();
}

document.addEventListener("visibilitychange", setMotionState);
motionPreference.addEventListener("change", setMotionState);
document.addEventListener("astro:page-load", initializeTypingTargets);
document.addEventListener("astro:after-swap", setMotionState);
initializeTypingTargets();
