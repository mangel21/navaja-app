/* Oculta el icono roto mientras falten capturas en assets/shots/.
   Cuando el PNG exista en su ruta, se muestra encima sin tocar el HTML. */
document.querySelectorAll(".shot-frame img").forEach((img) => {
  const hide = () => {
    img.dataset.missing = "1";
  };
  img.addEventListener("error", hide);
  if (img.complete && img.naturalWidth === 0) {
    hide();
  }
});
