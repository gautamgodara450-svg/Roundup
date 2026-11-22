import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { TextInput as PaperTextInput } from 'react-native-paper';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = Omit<React.ComponentProps<typeof PaperTextInput>, 'secureTextEntry' | 'right' | 'mode' | 'label'> & { label?: string };
const showPasswordIcon = ({ color, size }: { color: string; size: number }) => <Eye color={color} size={size} />;
const hidePasswordIcon = ({ color, size }: { color: string; size: number }) => <EyeOff color={color} size={size} />;

/** One Material 3 password field shared by sign-in, sign-up and recovery. */
export default function PasswordField({ label = 'Password', style, ...props }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [visible, setVisible] = useState(false);

  return (
    <PaperTextInput
      {...props}
      accessibilityLabel={props.accessibilityLabel || label}
      activeOutlineColor={palette.primary}
      autoCapitalize="none"
      autoCorrect={false}
      label={label}
      mode="outlined"
      outlineColor={palette.outline}
      outlineStyle={styles.outline}
      right={<PaperTextInput.Icon
        accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        forceTextInputFocus={false}
        icon={visible ? hidePasswordIcon : showPasswordIcon}
        onPress={() => setVisible(current => !current)}
      />}
      secureTextEntry={!visible}
      style={[styles.input, style]}
    />
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  input: { backgroundColor: palette.elevation.level1, minHeight: 56 },
  outline: { borderRadius: 16 },
});

