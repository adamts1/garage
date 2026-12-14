import {
  hasPhotoStages, PHOTO_STAGES, photoLimit, PhotoStage, photosInGroup, type Ticket, type TicketPhoto,
} from '@garage/shared';
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconPhoto, IconTrash } from '../../icons';
import styles from './ticketPhotos.module.css';
import { usePhotoUpload, type PhotoUpload } from './usePhotoUpload';

/**
 * The text key of each group.
 * The keys are written in full, so the translation key test finds them.
 */
const STAGE_LABEL_KEYS: Record<PhotoStage, string> = {
  [PhotoStage.Damage]: 'ticket.photoStage.damage',
  [PhotoStage.Repair]: 'ticket.photoStage.repair',
};

/** A ticket with no stages has one group, and its photos are damage photos by default. */
const ONE_GROUP: readonly PhotoStage[] = [PhotoStage.Damage];

export interface PhotosSectionProps {
  ticket: Ticket;
  photos: TicketPhoto[];
  /** Called after a photo is added or deleted, so the page reads the list again. */
  onChanged: () => void;
  /** False for a cancelled ticket. A cancelled ticket keeps its photos and takes no change. */
  canEdit: boolean;
}

/**
 * The photos of a ticket on the web ticket page: the grid, the upload and the viewer.
 * A body-shop ticket shows two groups, the damage and the repair. Each group has
 * its own count and its own limit. A mechanics ticket shows one group.
 */
export default function PhotosSection({ ticket, photos, onChanged, canEdit }: PhotosSectionProps): ReactNode {
  const { t } = useTranslation();
  const [viewing, setViewing] = useState<TicketPhoto | null>(null);
  const upload: PhotoUpload = usePhotoUpload({ ticketKey: ticket.k, kind: ticket.kind, photos, onChanged });

  const hasStages: boolean = hasPhotoStages(ticket.kind);
  const groups: readonly PhotoStage[] = hasStages ? PHOTO_STAGES : ONE_GROUP;

  const deleteViewed = async (photo: TicketPhoto): Promise<void> => {
    const isDeleted: boolean = await upload.removePhoto(photo);
    if (isDeleted) {
      setViewing(null);
    }
  };

  return (
    <section className="card" id="tp-photos">
      <div className="tp-works-head">
        <h3 className="card-title"><IconPhoto /> {t('ticket.photos')}</h3>
        <span className="card-count">{t('ticket.photoCount', { count: photos.length })}</span>
      </div>

      {groups.map((stage: PhotoStage): ReactNode => (
        <PhotoGroup
          key={stage}
          ticket={ticket}
          stage={stage}
          title={hasStages ? t(STAGE_LABEL_KEYS[stage]) : null}
          photos={photosInGroup(photos, ticket.kind, stage)}
          upload={upload}
          onView={setViewing}
        />
      ))}

      {viewing && (
        <PhotoViewer
          photo={viewing}
          canDelete={canEdit}
          onClose={(): void => setViewing(null)}
          onDelete={(): void => { void deleteViewed(viewing); }}
        />
      )}
    </section>
  );
}

interface PhotoGroupProps {
  ticket: Ticket;
  stage: PhotoStage;
  /** The name of the group, or null for a ticket with one group. */
  title: string | null;
  photos: TicketPhoto[];
  upload: PhotoUpload;
  onView: (photo: TicketPhoto) => void;
}

/** One group of photos: its count, its grid and its upload button. */
function PhotoGroup({ ticket, stage, title, photos, upload, onView }: PhotoGroupProps): ReactNode {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);

  const limit: number = photoLimit(ticket.kind);
  const waitingCount: number = upload.waitingIn(stage);
  const isFull: boolean = upload.remainingIn(stage) === 0;

  const onFilesPicked = (event: ChangeEvent<HTMLInputElement>): void => {
    const files: File[] = Array.from(event.target.files ?? []);
    /** The value is cleared, so the same file can be selected again after a failure. */
    event.target.value = '';
    if (files.length > 0) {
      upload.addPhotos(files, stage);
    }
  };

  return (
    <div className={styles.group}>
      <div className={styles.groupHead}>
        {title !== null && <h4 className={styles.groupTitle}>{title}</h4>}
        <span className={styles.groupCount}>{t('ticket.photoUpload.count', { count: photos.length, limit })}</span>
        <span className={styles.spacer} />
        {waitingCount > 0 && (
          <span className={styles.uploading} role="status">
            {t('ticket.photoUpload.uploading', { count: waitingCount })}
          </span>
        )}
        {/**
          * The button is disabled and not hidden when the group is full.
          * A button that is gone makes the person look for it.
          */}
        <button
          type="button"
          className="btn ghost"
          disabled={isFull}
          title={isFull ? t('ticket.photoUpload.fullHint', { count: limit }) : undefined}
          onClick={(): void => fileInput.current?.click()}
        >
          {t('ticket.photoUpload.add')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-label={title === null ? t('ticket.photoUpload.add') : `${t('ticket.photoUpload.add')} - ${title}`}
          onChange={onFilesPicked}
        />
      </div>

      {photos.length === 0 ? (
        <p className="photo-empty">{t(title === null ? 'ticket.noPhotos' : 'ticket.photoUpload.emptyGroup')}</p>
      ) : (
        <div className="photo-grid">
          {photos.map((photo: TicketPhoto): ReactNode => (
            <button
              key={photo.id}
              type="button"
              className="photo-cell"
              onClick={(): void => onView(photo)}
              title={photo.caption || photo.createdAt}
            >
              <img
                src={photo.url}
                alt={photo.caption || t('ticket.photoAlt', { key: ticket.k })}
                loading="lazy"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface PhotoViewerProps {
  photo: TicketPhoto;
  canDelete: boolean;
  onClose: () => void;
  onDelete: () => void;
}

/**
 * One photo on the full screen.
 * The viewer is put in the body of the document. The section is in a fieldset
 * that is disabled on a cancelled ticket, and a button in a disabled fieldset
 * does not work. In the body, the close button always works.
 */
function PhotoViewer({ photo, canDelete, onClose, onDelete }: PhotoViewerProps): ReactNode {
  const { t } = useTranslation();

  return createPortal(
    <div
      className="photo-lightbox"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <img src={photo.url} alt={photo.caption || t('ticket.photoAltPlain')} />
      <div className="photo-lightbox-bar" onClick={(event): void => event.stopPropagation()}>
        <span>{photo.caption || photo.createdAt}</span>
        {canDelete && (
          <button type="button" className="btn ghost" onClick={onDelete}>
            <IconTrash /> {t('ticket.photoUpload.delete')}
          </button>
        )}
        <button type="button" className="btn ghost" onClick={onClose}>{t('common.close')}</button>
      </div>
    </div>,
    document.body,
  );
}
