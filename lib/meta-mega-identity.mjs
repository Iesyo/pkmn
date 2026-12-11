// Collapse only Mega transformations, not regional or persistent forms.
// Source labels remain authoritative evidence; an item does not prove Mega use.
export function megaBaseSpecies(value) {
  return typeof value === "string" ? value.trim().replace(/-Mega(?:-[A-Za-z0-9]+)?$/i,"") : "";
}
export function observedMegaIdentity(species, normalize) {
  const exact=normalize(species), base=normalize(megaBaseSpecies(species));
  return {baseSpeciesId:base,megaFormId:base===exact?null:exact};
}
