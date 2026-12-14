import { api, getErrorMessage } from '../api';

export interface DeleteSummary {
  subfolders: number;
  tasks: number;
  files: number;
  checklist_items: number;
  requirements: number;
  /** Chat groups linked to it: they stay, but lose the link. */
  chats: number;
}

export interface UserBrief {
  id: string;
  name: string;
  avatar_url: string | null;
  role: string;
  company_id: string | null;
  /** Set while they are in Focus mode (ISO time they are quiet until). */
  focus_until?: string | null;
  /** Only on the people a head can pick to view a subfolder. */
  email?: string;
  /** Only in the viewer picker: already a member or head of that subfolder. */
  member?: boolean;
}

/** Who beyond its own members can see a subfolder: nobody, everyone in the project's company (read only), or everyone there (as members). */
/** hidden: members only. everyone: the whole company can view. selected: only the people picked can view. Non-members can never change anything. */
export type Visibility = 'hidden' | 'everyone' | 'selected';

export interface Subfolder {
  id: string;
  project_id: string;
  name: string;
  heads: UserBrief[];
  /** Includes the heads. */
  members: UserBrief[];
  created_by: string;
  created_at: string;
  /** Only heads of this subfolder (and admins) can edit it. */
  can_edit: boolean;
  viewer_is_head: boolean;
  visibility: Visibility;
  /** The people picked for "selected"; only sent to whoever can change visibility. */
  viewers: UserBrief[];
  /** Admins and the heads of this subfolder. */
  can_set_visibility: boolean;
  /** False when the person can only read it (not a member). */
  can_work: boolean;
  /** False when it is hidden from the project's clients. */
  client_visible?: boolean;
  /** Admins and the heads of this subfolder. */
  can_set_client_visibility?: boolean;
}

export interface Project {
  id: string;
  name: string;
  company_id: string;
  /** Every company the project belongs to (the main one first). */
  company_ids: string[];
  /** YYYY-MM-DD, optional. */
  start_date: string | null;
  /** Short description, up to 200 characters. */
  description: string;
  client_ids: string[];
  created_by: string;
  created_at: string;
  subfolder_count: number;
  can_edit: boolean;
  can_create_subfolder: boolean;
}

export interface ProjectDetail extends Project {
  /** Admins and the heads of any of its subfolders: the Clients tab. */
  can_manage_clients?: boolean;
  clients: UserBrief[];
  subfolders: Subfolder[];
}

export interface SubfolderInput {
  name: string;
  head_ids: string[];
  member_ids: string[];
  /** Only when creating; left out, the clients don't see it. */
  client_visible?: boolean;
}

export interface ProjectInput {
  name: string;
  company_id: string;
  company_ids?: string[];
  start_date?: string | null;
  description?: string;
  client_ids: string[];
  first_subfolder: SubfolderInput;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const projectApi = {
  list: () => call<Project[]>(() => api.get('/projects'), 'Could not load projects'),
  get: (id: string) => call<ProjectDetail>(() => api.get(`/projects/${id}`), 'Could not load the project'),
  create: (input: ProjectInput) =>
    call<ProjectDetail>(() => api.post('/projects', input), 'Could not create the project'),
  update: (id: string, input: Partial<Pick<ProjectInput, 'name' | 'company_id' | 'company_ids' | 'start_date' | 'description' | 'client_ids'>>) =>
    call<ProjectDetail>(() => api.patch(`/projects/${id}`, input), 'Could not save the project'),
  remove: (id: string) => call<void>(() => api.delete(`/projects/${id}`), 'Could not delete the project'),

  createSubfolder: (projectId: string, input: SubfolderInput) =>
    call<Subfolder>(() => api.post(`/projects/${projectId}/subfolders`, input), 'Could not create the subfolder'),
  getSubfolder: (id: string) => call<Subfolder>(() => api.get(`/subfolders/${id}`), 'Could not load the subfolder'),
  updateSubfolder: (id: string, input: Partial<SubfolderInput>) =>
    call<Subfolder>(() => api.patch(`/subfolders/${id}`, input), 'Could not save the subfolder'),

  setVisibility: (id: string, visibility: Visibility, viewerIds: string[] = []) =>
    call<Subfolder>(() => api.patch(`/subfolders/${id}/visibility`, { visibility, viewer_ids: viewerIds }), 'Could not change who can see the subfolder'),
  /** Company employees a head can pick for "selected" (members are left out). */
  viewerCandidates: (id: string) => call<UserBrief[]>(() => api.get(`/subfolders/${id}/viewer-candidates`), 'Could not load the team'),

  /** What deleting a project / subfolder would take with it (admins), for the confirmation. */
  projectDeleteSummary: (id: string) => call<DeleteSummary>(() => api.get(`/projects/${id}/delete-summary`), 'Could not check what is inside'),
  subfolderDeleteSummary: (id: string) => call<DeleteSummary>(() => api.get(`/subfolders/${id}/delete-summary`), 'Could not check what is inside'),

  deleteSubfolder: (id: string) => call<void>(() => api.delete(`/subfolders/${id}`), 'Could not delete the subfolder'),

  /** Active team members, for the head / member pickers. */
  directory: () => call<UserBrief[]>(() => api.get('/users/directory'), 'Could not load the team')
};
