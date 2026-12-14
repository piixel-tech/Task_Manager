import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';
import type { Asset } from './taskApi';

/** A stage's key. Each subfolder has its own list of stages (`Deliverables.stages`, with names in `stage_labels`) that heads can edit. */
export type Stage = string;

/** One stage in a list sent to the server: a `key` keeps an existing stage (rename or move), no key adds a new one. */
export interface StageInput {
  key?: string;
  label: string;
}

/** A stage as the server names it: the key never changes, the label is what people read. */
export interface StageOut {
  key: Stage;
  label: string;
}

/** Who a saved list of stages applies to: one item (nothing else changes), all items of a type (and new ones), or the subfolder's default. */
export type StagesScope = { scope: 'item'; itemId: string } | { scope: 'type'; type: string } | { scope?: 'subfolder' };

export interface StagesUsage {
  counts: Record<Stage, number>;
  /** How many items the counts cover. */
  items: number;
}

/** One upload of a deliverable's final files and links. */
export interface FinalVersion {
  id: string;
  number: number;
  files: Asset[];
  note: string;
  uploaded_by: UserBrief | null;
  uploaded_at: string;
  can_delete: boolean;
}

export interface DeliverableItem {
  id: string;
  type: string;
  number: number;
  title: string;
  stage: Stage;
  /** This item's own stages in order: its own list, else its type's, else the subfolder's. The last is its finish line. */
  stages: StageOut[];
  /** It has stages of its own (shown as "Custom stages"). */
  custom_stages: boolean;
  updated_by: UserBrief | null;
  updated_at: string;
  /** Heads and admins any item, a member the ones they added. */
  can_delete: boolean;
  /** YYYY-MM-DD: when it should be delivered. */
  expected_date?: string | null;
  /** On its last stage. */
  delivered?: boolean;
  delivered_at?: string | null;
  /** Final files, the newest version first. */
  versions?: FinalVersion[];
  /** Clients: delivered, or given new files, since their last visit. */
  is_new?: boolean;
}

export interface TypeSummary {
  type: string;
  total: number;
  by_stage: Record<Stage, number>;
  /** Items that reached the last stage (posted). */
  done: number;
  remaining: number;
  /** 0-100: average position of the items along the stages. */
  progress: number;
  /** This type's stages. */
  stages: StageOut[];
  /** The type has stages of its own. */
  custom_stages: boolean;
}

export interface Deliverables {
  subfolder_id: string;
  month: string;
  /** Keys, in order; the last is the finish line. */
  stages: Stage[];
  /** key -> the name people read. */
  stage_labels: Record<Stage, string>;
  total: number;
  done: number;
  remaining: number;
  progress: number;
  by_stage: Record<Stage, number>;
  types: TypeSummary[];
  items: DeliverableItem[];
  can_set_counts: boolean;
  can_set_stage: boolean;
  /** Heads and admins: rename, add, delete and reorder the stages. */
  can_edit_stages: boolean;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** This month as YYYY-MM, in the browser's local time. */
export const currentMonth = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const deliverableApi = {
  get: (subfolderId: string, month: string) =>
    call<Deliverables>(() => api.get(`/subfolders/${subfolderId}/deliverables`, { params: { month } }), 'Could not load deliverables'),
  setCounts: (subfolderId: string, month: string, counts: Record<string, number>) =>
    call<Deliverables>(() => api.put(`/subfolders/${subfolderId}/deliverables/${month}`, { counts }), 'Could not save the counts'),
  setStage: (subfolderId: string, month: string, itemId: string, stage: Stage) =>
    call<Deliverables>(
      () => api.patch(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}`, { stage }),
      'Could not change the stage'
    ),
  addItems: (subfolderId: string, month: string, type: string, count: number) =>
    call<Deliverables>(() => api.post(`/subfolders/${subfolderId}/deliverables/${month}/items`, { type, count }), 'Could not add the items'),
  removeItem: (subfolderId: string, month: string, itemId: string) =>
    call<Deliverables>(() => api.delete(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}`), 'Could not delete the item'),
  /** Heads and admins: the whole list of stages, in order. Stages left out are deleted; their items move to the stage before when `moveItems`. */
  setStages: (subfolderId: string, month: string, stages: StageInput[], moveItems: boolean, target: StagesScope = {}) =>
    call<Deliverables>(
      () =>
        api.put(
          `/subfolders/${subfolderId}/deliverables/stages`,
          {
            stages,
            move_items: moveItems,
            scope: target.scope ?? 'subfolder',
            type: 'type' in target ? target.type : undefined,
            item_id: 'itemId' in target ? target.itemId : undefined
          },
          { params: { month } }
        ),
      'Could not save the stages'
    ),
  /** An item's stages go back to a fresh copy of the default. */
  resetItemStages: (subfolderId: string, month: string, itemId: string) =>
    call<Deliverables>(
      () => api.delete(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}/stages`),
      'Could not reset the stages'
    ),
  /** How many deliverables sit on each stage key, over all months: of everything, one type, or one item. */
  stagesUsage: (subfolderId: string, only: { type?: string; itemId?: string } = {}) =>
    call<StagesUsage>(
      () => api.get(`/subfolders/${subfolderId}/deliverables/stages/usage`, { params: { type: only.type, item_id: only.itemId } }),
      'Could not check the stages'
    ),
  setDate: (subfolderId: string, month: string, itemId: string, expectedDate: string | null) =>
    call<Deliverables>(
      () => api.put(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}/date`, { expected_date: expectedDate }),
      'Could not save the date'
    ),
  addFiles: (subfolderId: string, month: string, itemId: string, fileIds: string[], note: string) =>
    call<Deliverables>(
      () => api.post(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}/files`, { file_ids: fileIds, note }),
      'Could not upload the final files'
    ),
  removeVersion: (subfolderId: string, month: string, itemId: string, versionId: string) =>
    call<Deliverables>(
      () => api.delete(`/subfolders/${subfolderId}/deliverables/${month}/items/${itemId}/files/${versionId}`),
      'Could not delete the version'
    ),
  removeType: (subfolderId: string, month: string, type: string) =>
    call<Deliverables>(
      () => api.delete(`/subfolders/${subfolderId}/deliverables/${month}/types`, { params: { type } }),
      'Could not remove the type'
    )
};
