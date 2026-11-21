const revealMotionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const revealSelector = "[data-reveal]";
const staggerSelector = "[data-reveal-stagger]";
const maxStaggerDelay = 560;

let observer: IntersectionObserver | undefined;

function applyStaggerDelays(): void {
  document.querySelectorAll<HTMLElement>(staggerSelector).forEach((group) => {
    const step = Number(group.dataset.revealStagger) || 80;
    group.querySelectorAll<HTMLElement>(revealSelector).forEach((element, index) => {
      element.style.setProperty(
        "--reveal-delay",
        `${Math.min(index * step, maxStaggerDelay)}ms`,
      );
    });
  });
}

function initializeReveals(): void {
  observer?.disconnect();
  observer = undefined;

  if (revealMotionPreference.matches) return;

  const targets = [...document.querySelectorAll<HTMLElement>(revealSelector)].filter(
    (element) => !element.classList.contains("is-revealed"),
  );
  if (targets.length === 0) return;

  applyStaggerDelays();

  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const immediate: HTMLElement[] = [];
  const deferred: HTMLElement[] = [];
  for (const target of targets) {
    const rect = target.getBoundingClientRect();
    if (rect.top < viewportHeight * 0.98 && rect.bottom > 0) {
      immediate.push(target);
    } else {
      deferred.push(target);
    }
  }
  for (const target of immediate) {
    target.classList.add("is-revealed");
  }
  if (deferred.length === 0) return;

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-revealed");
        observer?.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px 8% 0px", threshold: 0 },
  );

  for (const target of deferred) observer.observe(target);
}

initializeReveals();
document.addEventListener("astro:page-load", initializeReveals);
