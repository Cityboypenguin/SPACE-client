import { requestDoc } from '../../../lib/graphql';
import { graphql } from '../../../generated';
import type { MediaPlacement, ReportTargetType } from '../../../generated/graphql';
import type { Video } from '../../../lib/video/fields';
import { ADMIN_TOKEN_KEY } from './auth';

const getAdminToken = () => localStorage.getItem(ADMIN_TOKEN_KEY) ?? undefined;

export type { MediaPlacement };

// 画像・動画が使われている場所。管理画面で開くための ID は場所に応じて入る。
export type MediaPlace = {
  placement: MediaPlacement;
  name?: string | null;
  postID?: string | null;
  courseID?: string | null;
  communityID?: string | null;
  targetDeleted: boolean;
  // 通報するときの対象（画像・動画が付いている先）。
  reportTargetType: ReportTargetType;
  reportTargetID: string;
  // 付いている先への通報の件数（対応済みも含む）。
  reportCount: number;
};

export type CatalogImage = {
  ID: string;
  url: string;
  width?: number | null;
  height?: number | null;
  place: MediaPlace;
  uploaderID: string;
  uploaderName: string;
  uploaderAccountID: string;
  createdAt: string;
};

export type CatalogVideo = {
  video: Video & { createdAt: string };
  place: MediaPlace;
  uploaderID: string;
  uploaderName: string;
  uploaderAccountID: string;
};

const ListImagesDocument = graphql(`
  query AdminListImages($placement: MediaPlacement, $uploaderID: ID, $limit: Int, $offset: Int) {
    adminListImages(placement: $placement, uploaderID: $uploaderID, limit: $limit, offset: $offset) {
      total
      items {
        ID
        url
        width
        height
        place {
          placement
          name
          postID
          courseID
          communityID
          targetDeleted
          reportTargetType
          reportTargetID
          reportCount
        }
        uploaderID
        uploaderName
        uploaderAccountID
        createdAt
      }
    }
  }
`);

const ListVideosDocument = graphql(`
  query AdminListVideos($placement: MediaPlacement, $uploaderID: ID, $limit: Int, $offset: Int) {
    adminListVideos(placement: $placement, uploaderID: $uploaderID, limit: $limit, offset: $offset) {
      total
      items {
        video {
          ...VideoFields
          createdAt
        }
        place {
          placement
          name
          postID
          courseID
          communityID
          targetDeleted
          reportTargetType
          reportTargetID
          reportCount
        }
        uploaderID
        uploaderName
        uploaderAccountID
      }
    }
  }
`);

export type CatalogFilter = {
  placement?: MediaPlacement;
  uploaderID?: string;
};

export const listImages = async (filter: CatalogFilter, limit: number, offset: number) => {
  const data = await requestDoc(ListImagesDocument, { ...filter, limit, offset }, getAdminToken());
  return data.adminListImages;
};

export const listVideos = async (filter: CatalogFilter, limit: number, offset: number) => {
  const data = await requestDoc(ListVideosDocument, { ...filter, limit, offset }, getAdminToken());
  return data.adminListVideos;
};

// 公開を停止した（利用者の目から外した）画像。
export type RemovedImage = {
  ID: string;
  url: string;
  place: MediaPlace;
  uploaderID: string;
  uploaderName: string;
  uploaderAccountID: string;
  createdAt: string;
  removedAt: string;
  // 通報のために残している。残している間は自動で消えない。
  reported: boolean;
  expiresAt?: string | null;
};

const ListRemovedImagesDocument = graphql(`
  query AdminListRemovedImages($placement: MediaPlacement, $uploaderID: ID, $limit: Int, $offset: Int) {
    adminListRemovedImages(placement: $placement, uploaderID: $uploaderID, limit: $limit, offset: $offset) {
      total
      items {
        ID
        url
        place {
          placement
          name
          postID
          courseID
          communityID
          targetDeleted
          reportTargetType
          reportTargetID
          reportCount
        }
        uploaderID
        uploaderName
        uploaderAccountID
        createdAt
        removedAt
        reported
        expiresAt
      }
    }
  }
`);

const RemoveImageDocument = graphql(`
  mutation AdminRemoveImage($mediaID: ID!) {
    adminRemoveImage(mediaID: $mediaID)
  }
`);

const RestoreImageDocument = graphql(`
  mutation AdminRestoreImage($mediaID: ID!) {
    adminRestoreImage(mediaID: $mediaID)
  }
`);

export const listRemovedImages = async (filter: CatalogFilter, limit: number, offset: number) => {
  const data = await requestDoc(ListRemovedImagesDocument, { ...filter, limit, offset }, getAdminToken());
  return data.adminListRemovedImages;
};

// removeImage は画像の公開を止める（利用者の目から外す）。restoreImage で戻せる。
export const removeImage = async (mediaID: string) => {
  const data = await requestDoc(RemoveImageDocument, { mediaID }, getAdminToken());
  return data.adminRemoveImage;
};

export const restoreImage = async (mediaID: string) => {
  const data = await requestDoc(RestoreImageDocument, { mediaID }, getAdminToken());
  return data.adminRestoreImage;
};
