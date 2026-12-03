// Aniyomi extension compatibility layer for Yozora
// Bridges to the Android AniyomiManager via the WebView addJavascriptInterface

// Load installed extension list from the Android bridge
export async function loadAniyomiExtensions() {
  return new Promise((resolve) => {
    if (window.Android && window.Android.aniyomiGetSourcesJson) {
      const json = window.Android.aniyomiGetSourcesJson();
      try {
        const arr = JSON.parse(json);
        resolve(arr.map(e => ({
          id: e.id,
          name: e.name,
          class: e.class,
          nsfw: e.nsfw
        }) || []));
      } catch (e) {
        resolve([]);
      }
    } else {
      resolve([]);
    }
  });
}

// Load sources for a specific Aniyomi extension
export async function loadAniyomiSources(extId) {
  return new Promise((resolve) => {
    if (window.Android && window.Android.aniyomiLoadSources) {
      window.Android.aniyomiLoadSources(extId, null);
      // The sources will be available via window.YozoraBridge or androidAniyomiSources
      // Poll until available
      const check = setInterval(() => {
        if (window.androidAniyomiSources) {
          clearInterval(check);
          try {
            const arr = JSON.parse(window.androidAniyomiSources);
            resolve(arr.map(s => ({
              id: s.id,
              name: s.name
            }) || []));
          } catch (e) {
            resolve([]);
          }
        }
      }, 200);
      setTimeout(() => { clearInterval(check); resolve([]); }, 5000);
    } else {
      resolve([]);
    }
  });
}

// Get installed extension IDs
export function getAniyomiInstalledIds() {
  if (window.Android && window.Android.installedIds) {
    return window.Android.installedIds().split(',').filter(Boolean);
  }
  return [];
}

// Get extension details by ID
export function getAniyomiExtensionDetails(id) {
  if (window.Android && window.Android.extensionDetails) {
    return JSON.parse(window.Android.extensionDetails(id));
  }
  return {};
}

// Open an Aniyomi extension APK for installation
export function installAniyomiExtension(apkPath) {
  if (window.Android && window.Android.installApk) {
    window.Android.installApk(apkPath);
    return true;
  }
  return false;
}

// Test an extension source
export async function testAniyomiSource(source) {
  if (window.Android && window.Android.testSource) {
    return JSON.parse(window.Android.testSource(source.id));
  }
  return { ok: false, error: 'No test function available' };
}

// Add Aniyomi source to the source list (if managed UI is available)
export function addAniyomiSource(source) {
  // This would be called from the extensions manage screen
  // For now, just log and return
  console.log('Adding Aniyomi source:', source);
  return false;
}

// Initialize Aniyomi extensions on app boot
export function initAniyomi() {
  if (window.Android && window.Android.aniyomiLoadExtensions) {
    window.Android.aniyomiLoadExtensions();
    // Wait a moment for extensions to load, then emit event
    setTimeout(() => {
      if (window.dispatchEvent) {
        window.dispatchEvent(new CustomEvent('aniyomi-extensions-changed', {
          detail: { installed: window.Android.installedIds ? window.Android.installedIds().split(',').filter(Boolean) : [] }
        }));
      }
    }, 500);
  }
}

// Auto-initialize on script load
initAniyomi();