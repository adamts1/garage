/**
 * This file holds the photo choice of a form before the save: keep the
 * photo as it is, replace it with a chosen file, or take it away. The form
 * shows the choice at once. The write happens with the rest of the row.
 */

export enum PhotoChange {
  Keep = 'keep',
  Replace = 'replace',
  Remove = 'remove',
}

export interface PhotoDraft {
  change: PhotoChange;
  /** The chosen file. Set only when the change is Replace. */
  file: File | null;
  /** A local link to the chosen file, for the preview. Set only with a file. */
  previewUrl: string | null;
}

export const KEEP_PHOTO: PhotoDraft = {
  change: PhotoChange.Keep,
  file: null,
  previewUrl: null,
};

/**
 * A test environment has no object links. The preview then stays the
 * initials, and the save still works.
 */
function makePreviewUrl(file: File): string | null {
  if (typeof URL.createObjectURL !== 'function') {
    return null;
  }

  return URL.createObjectURL(file);
}

export function replacePhoto(file: File): PhotoDraft {
  return {
    change: PhotoChange.Replace,
    file,
    previewUrl: makePreviewUrl(file),
  };
}

export function removePhoto(): PhotoDraft {
  return {
    change: PhotoChange.Remove,
    file: null,
    previewUrl: null,
  };
}

/**
 * An object link holds the file in memory until it is released. The form
 * releases the link when the choice changes and when the form closes.
 */
export function releasePhotoDraft(draft: PhotoDraft): void {
  if (draft.previewUrl && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(draft.previewUrl);
  }
}
