import { Alert, type AlertButton, type AlertOptions } from 'react-native';

export type RoundupAlertRequest = {
  buttons: AlertButton[];
  message?: string;
  options?: AlertOptions;
  title: string;
};

type AlertPresenter = (request: RoundupAlertRequest) => void;
type AlertBridgeState = {
  installed: boolean;
  nativeAlert: typeof Alert.alert;
  presenter?: AlertPresenter;
};

const bridgeGlobal = globalThis as typeof globalThis & {
  __roundupAlertBridge?: AlertBridgeState;
};

const bridge = bridgeGlobal.__roundupAlertBridge ?? {
  installed: false,
  nativeAlert: Alert.alert.bind(Alert),
};
bridgeGlobal.__roundupAlertBridge = bridge;

export function installRoundupAlertBridge() {
  if (bridge.installed) return;
  bridge.installed = true;
  Alert.alert = (title, message, buttons, options) => {
    // Completed routine actions should not require an acknowledgement tap.
    const acknowledgement = !buttons?.length || (buttons.length === 1 && /^(ok|done|close)$/i.test(buttons[0].text || 'OK'));
    if (acknowledgement && /^(success|done|saved|profile updated|changes saved|message deleted|messages deleted|chat deleted|post deleted|comment deleted|copied|link copied)$/i.test(title.trim())) {
      buttons?.[0]?.onPress?.();
      return;
    }
    if (!bridge.presenter) {
      bridge.nativeAlert(title, message, buttons, options);
      return;
    }
    bridge.presenter({
      buttons: buttons?.length ? buttons : [{ text: 'OK' }],
      message,
      options,
      title,
    });
  };
}

export function setRoundupAlertPresenter(presenter?: AlertPresenter) {
  bridge.presenter = presenter;
  return () => {
    if (bridge.presenter === presenter) bridge.presenter = undefined;
  };
}
