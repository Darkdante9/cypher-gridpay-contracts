import { xdr } from "@stellar/stellar-sdk";
import {
  BaseGridPayClient,
  GridPayClientConfig,
  WriteInvocationOptions,
  WriteResult,
  addressToScVal,
  stringToScVal,
} from "./base.js";

export interface SystemStatus {
  [key: string]: unknown;
}

export interface EmergencyPauseAllParams {
  pauser: string;
  reason: string;
}

export interface EmergencyUnpauseAllParams {
  pauser: string;
}

export interface HarvestAllProtocolFeesParams {
  caller: string;
  tokens: string[];
}

export interface FeeHarvestReport {
  token: string;
  total_swept: bigint;
  [key: string]: unknown;
}

export class AdminClient extends BaseGridPayClient {
  constructor(config: GridPayClientConfig) {
    super("admin", config);
  }

  async getSystemStatus(): Promise<SystemStatus> {
    return this.invokeRead<SystemStatus>("get_system_status", []);
  }

  async emergencyPauseAll(
    params: EmergencyPauseAllParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "emergency_pause_all",
      [
        addressToScVal(params.pauser, "pauser"),
        stringToScVal(params.reason),
      ],
      { sourcePublicKey: params.pauser, ...options },
    );
  }

  async emergencyUnpauseAll(
    params: EmergencyUnpauseAllParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "emergency_unpause_all",
      [addressToScVal(params.pauser, "pauser")],
      { sourcePublicKey: params.pauser, ...options },
    );
  }

  async harvestAllProtocolFees(
    params: HarvestAllProtocolFeesParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<FeeHarvestReport[]>> {
    const tokenVec = xdr.ScVal.scvVec(
      params.tokens.map((t, i) => addressToScVal(t, `tokens[${i}]`)),
    );
    return this.invokeWrite<FeeHarvestReport[]>(
      "harvest_all_protocol_fees",
      [addressToScVal(params.caller, "caller"), tokenVec],
      { sourcePublicKey: params.caller, ...options },
    );
  }
}
