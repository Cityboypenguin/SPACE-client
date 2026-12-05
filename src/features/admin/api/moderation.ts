import { requestDoc } from '../../../lib/graphql';
import { graphql } from '../../../generated';
import type { ModerationMediaKind } from '../../../generated/graphql';
import { ADMIN_TOKEN_KEY } from './auth';

const getAdminToken = () => localStorage.getItem(ADMIN_TOKEN_KEY) ?? undefined;

export type { ModerationMediaKind };

// AI による画像・動画の判定（サーバーの docs/content-moderation.md）。
const StatusDocument = graphql(`
  query AdminModerationStatus {
    adminModerationStatus {
      configured
      reachable
      modelVersion
      kinds {
        kind
        enabled
        ready
        scannedLast24h
        gaveUp
        lastScannedAt
      }
    }
  }
`);

const SetEnabledDocument = graphql(`
  mutation AdminSetModerationEnabled($kind: ModerationMediaKind!, $enabled: Boolean!) {
    adminSetModerationEnabled(kind: $kind, enabled: $enabled) {
      configured
      reachable
      modelVersion
      kinds {
        kind
        enabled
        ready
        scannedLast24h
        gaveUp
        lastScannedAt
      }
    }
  }
`);


export const getModerationStatus = async () => {
  const data = await requestDoc(StatusDocument, {}, getAdminToken());
  return data.adminModerationStatus;
};

export type ModerationStatus = Awaited<ReturnType<typeof getModerationStatus>>;

export const setModerationEnabled = async (kind: ModerationMediaKind, enabled: boolean) => {
  const data = await requestDoc(SetEnabledDocument, { kind, enabled }, getAdminToken());
  return data.adminSetModerationEnabled;
};
