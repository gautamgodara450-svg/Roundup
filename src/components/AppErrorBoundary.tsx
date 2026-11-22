import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { RefreshCw, TriangleAlert } from 'lucide-react-native';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = { children: ReactNode };
type State = { hasError: boolean; recoveryKey: number };

export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, recoveryKey: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _errorInfo: ErrorInfo) {
    // Connect the production crash-reporting provider here.
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback onReload={() => this.setState(current => ({
        hasError: false,
        recoveryKey: current.recoveryKey + 1,
      }))} />;
    }

    return <React.Fragment key={this.state.recoveryKey}>{this.props.children}</React.Fragment>;
  }
}

function ErrorFallback({ onReload }: { onReload: () => void }) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  return <View style={styles.container}>
    <View style={styles.iconShell}>
      <TriangleAlert color={palette.onErrorContainer} size={30} strokeWidth={2.2} />
    </View>
    <Text style={styles.title}>Something went wrong</Text>
    <Text style={styles.message}>
      Roundup hit an unexpected problem. Reload the app to continue; an unsent draft may need to be entered again.
    </Text>
    <TouchableOpacity accessibilityLabel="Reload Roundup" accessibilityRole="button" style={styles.button} onPress={onReload}>
      <RefreshCw color={palette.onPrimary} size={17} strokeWidth={2.4} />
      <Text style={styles.buttonText}>Reload Roundup</Text>
    </TouchableOpacity>
  </View>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: palette.background,
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  title: { color: palette.onBackground, fontSize: 22, fontWeight: '700' },
  iconShell: {
    alignItems: 'center',
    backgroundColor: palette.errorContainer,
    borderRadius: 28,
    height: 56,
    justifyContent: 'center',
    marginBottom: 18,
    width: 56,
  },
  message: { color: palette.onSurfaceVariant, lineHeight: 20, marginTop: 8, maxWidth: 310, textAlign: 'center' },
  button: {
    alignItems: 'center',
    backgroundColor: palette.primary,
    borderRadius: 999,
    flexDirection: 'row',
    marginTop: 20,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  buttonText: { color: palette.onPrimary, fontWeight: '700', marginLeft: 8 },
});
