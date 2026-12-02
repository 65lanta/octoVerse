export const initialState = {
  songs: [
    { id: 'song-no-sleep', title: 'NO SLEEP', artist: 'Raq Baby', duration: '2:47', stage: 'MASTER', updated: 'Today', favorite: true },
    { id: 'song-hellcat', title: 'HELLCAT', artist: 'Raq Baby', duration: '3:12', stage: 'MIX 6', updated: 'Yesterday' },
    { id: 'song-back-outside', title: 'BACK OUTSIDE', artist: 'Raq Baby', duration: '2:31', stage: 'MASTER', updated: 'Nov 15' },
    { id: 'song-geeked', title: 'GEEKED', artist: 'Raq Baby', duration: '2:58', stage: 'ROUGH', updated: 'Nov 13' },
    { id: 'song-pain-music', title: 'PAIN MUSIC', artist: 'Raq Baby', duration: '3:04', stage: 'UNFINISHED', updated: 'Nov 11' }
  ],
  projects: [
    { id: 'project-young-n-turnt', name: 'YOUNG N TURNT', type: 'Mixtape', status: 'Draft', songIds: ['song-no-sleep', 'song-hellcat', 'song-back-outside', 'song-geeked'] },
    { id: 'project-singles', name: 'POSSIBLE SINGLES', type: 'Collection', status: 'Working', songIds: ['song-no-sleep', 'song-back-outside'] }
  ],
  beats: [
    { id: 'beat-nightshift', title: 'NIGHTSHIFT', producer: '65lanta', bpm: 148, key: 'F#m', mood: 'Dark · Aggressive', source: 'external', asset: 'MP3', liked: false, stacked: false, preserved: false },
    { id: 'beat-demon-time', title: 'DEMON TIME', producer: 'Kiebii', bpm: 156, key: 'Cm', mood: 'Turnt · Spacey', source: 'pcloud', asset: 'WAV 32f/48k', liked: true, stacked: false, preserved: true },
    { id: 'beat-still-here', title: 'STILL HERE', producer: 'Procision', bpm: 142, key: 'D#m', mood: 'Melodic · Pain', source: 'external', asset: 'M4A', liked: false, stacked: false, preserved: false }
  ],
  selectedProjectId: 'project-young-n-turnt',
  actionHistory: []
};

export function addSongReference(project, songId) {
  if (project.songIds.includes(songId)) return { ...project, songIds: [...project.songIds] };
  return { ...project, songIds: [...project.songIds, songId] };
}

export function removeSongReference(project, songId) {
  return { ...project, songIds: project.songIds.filter((id) => id !== songId) };
}

export function reorderSongReferences(project, fromIndex, toIndex) {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= project.songIds.length || toIndex >= project.songIds.length) return { ...project, songIds: [...project.songIds] };
  const ids = [...project.songIds];
  const [moved] = ids.splice(fromIndex, 1);
  ids.splice(toIndex, 0, moved);
  return { ...project, songIds: ids };
}

export function applyBeatIntent(beat, intent) {
  if (!['like', 'stack', 'record'].includes(intent)) return { ...beat };
  return {
    ...beat,
    liked: intent === 'like' ? true : beat.liked,
    stacked: intent === 'stack' ? true : beat.stacked,
    preserved: true,
    preservationReason: intent,
    preservationState: beat.source === 'external' ? 'archive-requested' : 'already-protected'
  };
}
