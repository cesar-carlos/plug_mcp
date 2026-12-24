/** F01 public registration outcomes. 202 generic never implies a pending account. */

export type GestaoCadastroPollStatus =
  "pending" | "expired" | "approved" | "rejected" | "blocked" | "unknown";

export type GestaoCadastroPedido =
  | {
      readonly outcome: "submitted";
      readonly httpStatus: 201;
      readonly registrationPollToken: string;
      readonly message: string;
    }
  | {
      readonly outcome: "generic";
      readonly httpStatus: 202;
      readonly message: string;
    };

export type GestaoCadastroUserPedido =
  | {
      readonly outcome: "submitted";
      readonly httpStatus: 201;
      readonly message: string;
      readonly userId: string;
      readonly status: string;
      readonly role: string;
    }
  | {
      readonly outcome: "generic";
      readonly httpStatus: 202;
      readonly message: string;
    };

export interface GestaoCadastroPoll {
  readonly status: GestaoCadastroPollStatus;
  readonly decides: false;
}

export interface GestaoCadastroRevisao {
  readonly kind: "client_registration_review" | "user_registration_review";
  readonly decisionEligible: boolean;
  readonly tokenStatus: "pending" | "expired" | "unknown";
  readonly effectOnGet: false;
}

export interface GestaoCadastroDecisao {
  readonly decided: boolean;
  readonly action: "approve" | "reject";
}

export const GESTAO_F01_PIN_GAPS = [
  "H045_USER_DUPLICATE_IS_409_NOT_202",
  "H047_USER_STATUS_USES_REVIEW_TOKEN_NOT_REQUESTER_POLL",
  "H040_THUMBNAIL_MULTIPART_PIN_ONLY",
  "H014_REACTIVATION_AUTHORITY_VERSION_V22",
  "USER_PASSWORD_RECOVERY_NOT_IN_PIN",
  "USER_HTML_REVIEW_ALWAYS_SHOWS_FORMS",
  "H031_FAKE_RETRY_NOOP",
  "FAKE_DOES_NOT_PROVE_PRISMA_TOKEN_CONSUMPTION",
] as const;

export type GestaoF01PinGap = (typeof GESTAO_F01_PIN_GAPS)[number];
