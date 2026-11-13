/*
  J-187, J-195: на время перерисовки страница держит прежнюю высоту, иначе укоротившееся содержимое прижало бы
  прокрутку и блок уехал из-под указателя. Отпускается высота только до низа окна; хвост уходит с прокруткой вверх
*/
const hold = { depth: 0, previous: '', held: '', tail: null, view: null };

const rootOf = (view) => view.document.documentElement;

function stopTail() {
  hold.view?.removeEventListener?.('scroll', hold.tail);
  hold.tail = null;
  hold.view = null;
}

/* Высота содержимого — по низу body, не по scrollHeight: снятое ради замера удержание уже прижало бы прокрутку */
function contentBottom(view) {
  const body = view.document.body;
  if (!body?.getBoundingClientRect) return Infinity;
  return body.getBoundingClientRect().bottom + view.scrollY + (Number.parseFloat(view.getComputedStyle?.(body).marginBottom) || 0);
}

function fitTail(view) {
  const root = rootOf(view);
  const bottom = view.scrollY + view.innerHeight;
  if (!Number.isFinite(bottom) || contentBottom(view) >= bottom) {
    root.style.minHeight = hold.previous;
    stopTail();
    return;
  }
  root.style.minHeight = `${bottom}px`;
}

export function holdPageHeight(view = globalThis) {
  const root = rootOf(view);
  if (hold.depth === 0) {
    if (hold.tail) stopTail();
    else hold.previous = root.style.minHeight;
  }
  hold.depth += 1;
  hold.held = `${Math.max(root.scrollHeight, Number.parseFloat(root.style.minHeight) || 0)}px`;
  root.style.minHeight = hold.held;
}

/** Вложенные удержания общие: высоту отпускает последнее. */
export function releasePageHeight(view = globalThis) {
  if (hold.depth === 0) return;
  hold.depth -= 1;
  if (hold.depth > 0 || rootOf(view).style.minHeight !== hold.held) return;
  hold.tail = () => fitTail(view);
  hold.view = view;
  view.addEventListener?.('scroll', hold.tail, { passive: true });
  fitTail(view);
}
