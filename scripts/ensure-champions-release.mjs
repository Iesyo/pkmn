// The migration is idempotent at startup: a compatible release never reruns it.
export async function ensureChampionsRelease({ season, installedRegulation, migrate, log = console }) {
  if (!season || season.regulation === installedRegulation) return true;
  if (season.regulation !== "M-D") {
    log.warn("[M-D] No hay migrador instalado para " + season.regulation + ".");
    return false;
  }
  log.log("[M-D] Activando catálogo y verificando motor antes de iniciar la web...");
  try {
    await migrate();
    log.log("[M-D] Activación local completada.");
    return true;
  } catch (error) {
    log.error("[M-D] La migración no terminó. Se conserva el catálogo anterior; War Room no usará datos incompatibles. " + error.message);
    return false;
  }
}
