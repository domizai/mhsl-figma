// Following a pointer from pointerdown to the end of a drag. A drag can end in three ways: the button is released
// (pointerup), the browser cancels it (pointercancel), or the element loses hold of the pointer (lostpointercapture),
// for instance when the button is released outside the plugin's window. Listening for pointerup alone leaves a
// drag running forever in the other two cases. end() runs exactly once, whichever comes first.

export type DragEnd = 'up' | 'cancel' | 'lost';

export function trackPointer(
  el: Element,
  down: PointerEvent,
  move: (e: PointerEvent) => void,
  end: (how: DragEnd, e: PointerEvent) => void,
) {
  try {
    el.setPointerCapture(down.pointerId);
  } catch (_e) {
    // The pointer is no longer active; the listeners below still end the drag on its next event.
  }
  let done = false;
  const finish = (how: DragEnd) => (e: Event) => {
    if (done) return;
    done = true;
    el.removeEventListener('pointermove', move as EventListener);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('lostpointercapture', onLost);
    if (el.hasPointerCapture(down.pointerId)) el.releasePointerCapture(down.pointerId);
    end(how, e as PointerEvent);
  };
  const onUp = finish('up');
  const onCancel = finish('cancel');
  const onLost = finish('lost');
  el.addEventListener('pointermove', move as EventListener);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('lostpointercapture', onLost);
}
