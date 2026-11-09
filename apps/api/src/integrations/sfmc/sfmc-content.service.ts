import { Injectable } from '@nestjs/common';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentials } from './sfmc-credentials';

export interface ContentAsset {
  id: string;
  customerKey: string;
  name: string;
  html?: string;
}

/**
 * Content Builder.
 *
 * Orbit keeps the authored template in its own database — a marketer editing
 * copy should not need an SFMC login — and pushes an HTML asset across so the
 * same content is available to journeys built in Marketing Cloud. The local
 * copy is the editable one; the asset is a publication of it.
 */
@Injectable()
export class SfmcContentService {
  constructor(private readonly client: SfmcClient) {}

  async publish(
    credentials: SfmcCredentials,
    input: { name: string; customerKey: string; html: string; assetId?: string },
  ): Promise<ContentAsset> {
    if (credentials.mock) {
      return { id: `mock-asset-${input.customerKey}`, customerKey: input.customerKey, name: input.name };
    }

    const body = {
      name: input.name,
      customerKey: input.customerKey,
      // 208 is "htmlemail" in Content Builder's asset type table.
      assetType: { id: 208, name: 'htmlemail' },
      views: { html: { content: input.html } },
    };

    const response = await this.client.request<{ id: number; customerKey: string; name: string }>({
      credentials,
      method: input.assetId ? 'PATCH' : 'POST',
      operation: input.assetId ? 'content.update' : 'content.create',
      path: input.assetId ? `/asset/v1/content/assets/${input.assetId}` : '/asset/v1/content/assets',
      body,
    });

    return { id: String(response.id), customerKey: response.customerKey, name: response.name };
  }

  async list(credentials: SfmcCredentials, pageSize = 25): Promise<ContentAsset[]> {
    if (credentials.mock) return [];
    const response = await this.client.request<{ items?: { id: number; customerKey: string; name: string }[] }>({
      credentials,
      method: 'GET',
      operation: 'content.list',
      path: '/asset/v1/content/assets',
      query: { $pageSize: pageSize },
    });
    return (response.items ?? []).map((item) => ({
      id: String(item.id),
      customerKey: item.customerKey,
      name: item.name,
    }));
  }
}
