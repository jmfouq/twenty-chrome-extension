import { refreshSession } from '../auth/connectToTwenty';
import { HttpError, requestJson } from '../auth/requestJson';
import { clearSession, type TwentySession } from '../auth/session';

const REFRESH_MARGIN_MS = 60_000;

type GraphqlResponse<TData> = {
  data?: TData;
  errors?: { message: string; extensions?: { code?: string } }[];
};

export type McpToolResult = {
  content?: { type: string; text?: string }[];
  isError?: boolean;
};

type McpResponse = {
  result?: McpToolResult;
  error?: { message: string };
};

export class SignedOutError extends Error {
  constructor() {
    super('Ta session Twenty a expiré. Reconnecte-toi.');
  }
}

export class HostBlockedError extends Error {
  constructor(readonly origin: string) {
    super(`Chrome a bloqué l'accès à ${origin}.`);
  }
}

// Twenty answers the deprecated /s/ path with the address the route moved to.
const MOVED_ROUTE_PATTERN = /Call it at (https:\/\/\S+?) instead/;

export class TwentyApiError extends Error {
  constructor(
    message: string,
    readonly rawMessage: string,
  ) {
    super(message);
  }
}

export class TwentyClient {
  private refreshing: Promise<TwentySession> | null = null;
  private appRouteBaseUrl: string | null = null;

  constructor(
    private session: TwentySession,
    private readonly onSignedOut: () => void,
  ) {}

  get workspaceUrl() {
    return this.session.workspaceUrl;
  }

  get workspaceName() {
    return this.session.workspaceName;
  }

  getRecordUrl(objectNameSingular: 'person' | 'company' | 'opportunity', recordId: string) {
    return `${this.session.workspaceUrl}/object/${objectNameSingular}/${recordId}`;
  }

  graphql<TData>(query: string, variables: Record<string, unknown> = {}): Promise<TData> {
    return this.withFreshToken(() => this.send<TData>('graphql', query, variables));
  }

  metadata<TData>(query: string, variables: Record<string, unknown> = {}): Promise<TData> {
    return this.withFreshToken(() => this.send<TData>('metadata', query, variables));
  }

  // Direct mode lets app logic functions (such as People Data Labs) be called by their tool name.
  callTool(toolName: string, toolArguments: Record<string, unknown>): Promise<McpToolResult> {
    return this.withFreshToken(async () => {
      const response = await requestJson<McpResponse>(`${this.session.serverUrl}/mcp?mode=direct`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.session.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: toolName, arguments: toolArguments },
        }),
      });

      if (response.error || !response.result) {
        throw new TwentyApiError(
          response.error?.message ?? 'Réponse inattendue de Twenty.',
          response.error?.message ?? '',
        );
      }

      return response.result;
    });
  }

  // Calls an HTTP route of an installed app, such as the LinkedIn connector's settings.
  callAppRoute<TResponse>(path: string, body: Record<string, unknown> = {}): Promise<TResponse> {
    return this.withFreshToken(async () => {
      const post = async (url: string) => {
        try {
          return await requestJson<TResponse>(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        } catch (error) {
          if (error instanceof TypeError) {
            throw new HostBlockedError(new URL(url).origin);
          }

          throw error;
        }
      };

      if (this.appRouteBaseUrl) {
        return post(`${this.appRouteBaseUrl}${path}`);
      }

      try {
        return await post(`${this.session.serverUrl}/s${path}`);
      } catch (error) {
        const movedUrl = error instanceof HttpError ? JSON.stringify(error.body).match(MOVED_ROUTE_PATTERN)?.[1] : null;

        if (!movedUrl?.endsWith(path)) {
          throw error;
        }

        this.appRouteBaseUrl = movedUrl.slice(0, -path.length);

        return post(movedUrl);
      }
    });
  }

  private async withFreshToken<TResult>(run: () => Promise<TResult>): Promise<TResult> {
    if (this.session.expiresAt - REFRESH_MARGIN_MS < Date.now()) {
      await this.refresh();
    }

    try {
      return await run();
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 401)) {
        throw error;
      }

      await this.refresh();

      return run();
    }
  }

  private async send<TData>(endpoint: 'graphql' | 'metadata', query: string, variables: Record<string, unknown>) {
    const response = await requestJson<GraphqlResponse<TData>>(`${this.session.serverUrl}/${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.session.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });

    if (response.errors?.some((error) => error.extensions?.code === 'UNAUTHENTICATED')) {
      throw new HttpError(401, response);
    }

    if (response.errors?.length || !response.data) {
      const message = response.errors?.[0]?.message ?? 'Réponse inattendue de Twenty.';

      throw new TwentyApiError(
        /no permission to (write|update|create)/i.test(message)
          ? 'Ton rôle dans Twenty ne permet pas cette modification.'
          : message,
        message,
      );
    }

    return response.data;
  }

  private async refresh() {
    this.refreshing ??= refreshSession(this.session).finally(() => {
      this.refreshing = null;
    });

    try {
      this.session = await this.refreshing;
    } catch {
      await clearSession();
      this.onSignedOut();
      throw new SignedOutError();
    }
  }
}
