import { Injectable, Logger } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { SfmcAuthService } from './sfmc-auth.service';
import { SfmcCredentials } from './sfmc-credentials';

export interface DataFolder {
  id: number;
  name: string;
  parentId: number;
}

/**
 * The small amount of SOAP that Marketing Cloud still requires.
 *
 * Creating a Data Extension over REST needs a `categoryId` — the id of the
 * folder it lands in — and there is no REST endpoint that lists Data Extension
 * folders. `DataFolder` is SOAP-only, so this exists to answer one question:
 * which folder do the extensions go in?
 *
 * Scope is deliberately tiny. Everything else in this integration is REST, and
 * a general-purpose SOAP client would invite more of it.
 */
@Injectable()
export class SfmcSoapClient {
  private readonly logger = new Logger(SfmcSoapClient.name);

  constructor(private readonly auth: SfmcAuthService) {}

  /** Finds a Data Extension folder by name, or null when it does not exist. */
  async findFolder(credentials: SfmcCredentials, name: string): Promise<DataFolder | null> {
    const body = `
      <Retrieve xmlns="http://exacttarget.com/wsdl/partnerAPI">
        <RetrieveRequest>
          <ObjectType>DataFolder</ObjectType>
          <Properties>ID</Properties>
          <Properties>Name</Properties>
          <Properties>ContentType</Properties>
          <Properties>ParentFolder.ID</Properties>
          <Filter xsi:type="ComplexFilterPart">
            <LeftOperand xsi:type="SimpleFilterPart">
              <Property>ContentType</Property>
              <SimpleOperator>equals</SimpleOperator>
              <Value>dataextension</Value>
            </LeftOperand>
            <LogicalOperator>AND</LogicalOperator>
            <RightOperand xsi:type="SimpleFilterPart">
              <Property>Name</Property>
              <SimpleOperator>equals</SimpleOperator>
              <Value>${escapeXml(name)}</Value>
            </RightOperand>
          </Filter>
        </RetrieveRequest>
      </Retrieve>`;

    const xml = await this.call(credentials, 'Retrieve', body, 'folder.find');
    const results = xml.split('<Results').slice(1);
    if (results.length === 0) return null;

    // Several folders can share a name across content types; the filter above
    // already narrowed to Data Extension folders, so the first is the one.
    const first = results[0];
    const id = Number(text(first, 'ID'));
    if (!id) return null;

    return {
      id,
      name: text(first, 'Name') ?? name,
      parentId: Number(text(first, 'ParentFolder')?.match(/\d+/)?.[0] ?? 0),
    };
  }

  async createFolder(
    credentials: SfmcCredentials,
    name: string,
    parentId: number,
  ): Promise<DataFolder> {
    const body = `
      <Create xmlns="http://exacttarget.com/wsdl/partnerAPI">
        <Options/>
        <Objects xsi:type="DataFolder">
          <Name>${escapeXml(name)}</Name>
          <CustomerKey>${escapeXml(name)}</CustomerKey>
          <Description>Created by Orbit</Description>
          <ContentType>dataextension</ContentType>
          <IsActive>true</IsActive>
          <IsEditable>true</IsEditable>
          <AllowChildren>true</AllowChildren>
          <ParentFolder>
            <ID>${parentId}</ID>
          </ParentFolder>
        </Objects>
      </Create>`;

    const xml = await this.call(credentials, 'Create', body, 'folder.create');
    const id = Number(text(xml, 'NewID'));

    if (!id) {
      throw new IntegrationError(
        'SFMC',
        'SFMC_FOLDER_CREATE_FAILED',
        `Could not create the "${name}" folder in ${credentials.label}`,
        { providerBody: text(xml, 'StatusMessage') ?? xml.slice(0, 500) },
      );
    }
    return { id, name, parentId };
  }

  /**
   * The folder Orbit's Data Extensions live in, created on first use.
   *
   * Everything goes in one named folder rather than the account root: a
   * marketer opening Data Extensions should see Orbit's thirteen tables
   * grouped, not interleaved with their own.
   */
  async ensureFolder(credentials: SfmcCredentials, name: string): Promise<number> {
    const existing = await this.findFolder(credentials, name);
    if (existing) return existing.id;

    // Every Data Extension folder descends from the account's "Data Extensions"
    // root, whose id differs per account and so has to be looked up.
    const root = await this.findFolder(credentials, 'Data Extensions');
    if (!root) {
      throw new IntegrationError(
        'SFMC',
        'SFMC_ROOT_FOLDER_MISSING',
        `Could not find the Data Extensions root folder in ${credentials.label}`,
        {
          diagnostics:
            'A SOAP retrieve that returns no error message usually means the installed package ' +
            'is not permitted to use the SOAP API at all, whatever REST scopes it holds. ' +
            'Set the connection\'s Data Extension folder id instead.',
        },
      );
    }

    const created = await this.createFolder(credentials, name, root.id);
    this.logger.log(`Created Data Extension folder "${name}" (${created.id}) in ${credentials.label}`);
    return created.id;
  }

  private async call(
    credentials: SfmcCredentials,
    action: string,
    body: string,
    operation: string,
  ): Promise<string> {
    const token = await this.auth.getAccessToken(credentials);
    const endpoint = new URL('Service.asmx', credentials.soapBaseUrl).toString();

    // The OAuth token goes in the SOAP header as fueloauth — SFMC's own
    // bridge between the REST token and the legacy SOAP API.
    const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"
               xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
               xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <soap:Header>
    <fueloauth xmlns="http://exacttarget.com">${token}</fueloauth>
  </soap:Header>
  <soap:Body>${body}</soap:Body>
</soap:Envelope>`;

    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml', SOAPAction: action },
        body: envelope,
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    } catch (cause) {
      throw new IntegrationError('SFMC', 'SFMC_SOAP_UNREACHABLE', `Could not reach ${credentials.label}`, {
        cause,
        httpStatus: 504,
      });
    }

    const xml = await response.text();
    this.logger.log(
      JSON.stringify({
        provider: 'SFMC',
        connection: credentials.label,
        operation,
        transport: 'soap',
        status: response.status,
        durationMs: Date.now() - startedAt,
      }),
    );

    if (!response.ok || xml.includes('<soap:Fault>')) {
      throw new IntegrationError('SFMC', 'SFMC_SOAP_ERROR', `${credentials.label} rejected a SOAP request`, {
        providerStatus: response.status,
        providerBody: text(xml, 'faultstring') ?? xml.slice(0, 500),
        diagnostics: { operation },
      });
    }
    return xml;
  }
}

/**
 * First value of a tag. A parser would be more correct in general, but these
 * responses are a handful of known fields and adding an XML dependency for
 * two calls is not a trade worth making.
 */
function text(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
  return match?.[1]?.trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
