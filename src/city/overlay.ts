/** Show or hide a DOM overlay without removing it from layout code that sizes it. */
export function setOverlayVisible(element: { readonly style: { visibility: string } }, visible: boolean): void {
  element.style.visibility = visible ? '' : 'hidden';
}
