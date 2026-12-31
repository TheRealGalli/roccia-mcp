// Discover modules only. Music still validates the installation before editing.
// Probe fixed names, never paths supplied by a manifest or a project.
async function child(dir, name, file = false) {
  try {
    return await (file ? dir.getFileHandle(name) : dir.getDirectoryHandle(name));
  } catch (error) {
    if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') return null;
    throw error; // A lost grant must trigger reconnection, not an empty workspace.
  }
}

async function hasContent(dir) {
  const entries = dir.keys?.() ?? dir.entries?.() ?? dir.values?.() ?? [];
  for await (const item of entries) {
    const name = typeof item === 'string' ? item : Array.isArray(item) ? item[0] : item.name;
    if (!name.startsWith('.') && name.toLowerCase() !== 'desktop.ini') return true;
  }
  return false;
}

async function hasVision(dir, projects) {
  if (projects && await hasContent(projects)) return true;
  if (await child(dir, 'visions.js', true)) return true;
  if (!projects && dir.name !== 'Roccia Vision') return false;
  const mcp = await child(dir, 'mcp');
  return !!(mcp && await child(mcp, 'server.js', true));
}

export async function roots(handle) {
  const nestedAudio = await child(handle, 'Roccia Audio');
  const nestedVision = await child(handle, 'Roccia Vision');
  const legacy = await child(handle, 'motore');
  // Do not silently choose between two Music installations.
  const localAudio = !nestedAudio && handle.name !== 'Roccia Vision' &&
    (legacy || await child(handle, 'progetti') || await child(handle, '.studio'));
  const audio = localAudio ? handle : legacy ? null : nestedAudio;

  const candidate = nestedVision || handle;
  const projects = await child(candidate, 'projects');
  const vision = await hasVision(candidate, projects) ? candidate : null;
  const placeholder = !vision && !!(nestedVision || projects || handle.name === 'Roccia Vision' ||
    (!audio && !(await hasContent(handle))));
  return { audio, vision, placeholder, workspace: handle };
}
