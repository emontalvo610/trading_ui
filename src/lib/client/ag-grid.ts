import { AllCommunityModule, ModuleRegistry } from "ag-grid-community";

let modulesRegistered = false;

export function ensureAgGridModules() {
  if (modulesRegistered) {
    return;
  }

  ModuleRegistry.registerModules([AllCommunityModule]);
  modulesRegistered = true;
}
