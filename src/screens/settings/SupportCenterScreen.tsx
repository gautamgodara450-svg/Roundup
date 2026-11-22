import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TouchableOpacity, View, DeviceEventEmitter } from 'react-native';
import { Text, TextInput } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, ChevronDown, ChevronUp, Send } from 'lucide-react-native';

import { createSupportRequest, type SupportRequestCategory } from '../../services/appwriteSupport';
import { getAuthGeneration } from '../../services/appwriteAuth';
import ScreenHeader from '../../components/ScreenHeader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

type SupportMode = 'bug' | 'contact' | 'faq' | 'feature' | 'help';

const COPY: Record<SupportRequestCategory, { title: string; subtitle: string; subject: string }> = {
  bug: { title: 'Report a bug', subtitle: 'Tell us what happened and how we can reproduce it.', subject: 'Bug report' },
  contact: { title: 'Contact support', subtitle: 'Send a private request to the Roundup support team.', subject: 'Support request' },
  feature: { title: 'Request a feature', subtitle: 'Describe what would make Roundup better for you.', subject: 'Feature request' },
};

const FAQS = [
  { question: 'How do I control who sees my posts?', answer: 'Open Settings, then Privacy. A private account limits posts to approved followers.' },
  { question: 'Why is a nearby friend not showing?', answer: 'Both people need location permission and Nearby location enabled. Presence also expires when it is no longer fresh.' },
  { question: 'How do I remove a post?', answer: 'Open the post menu, choose Delete post, then confirm. The post and its related reactions are removed.' },
  { question: 'How do I report harmful content?', answer: 'Open the three-dot menu on a post, comment, profile, or message and choose Report.' },
];

export default function SupportCenterScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const mode = (route?.params?.mode || 'help') as SupportMode;
  const formMode: SupportRequestCategory | undefined = ['bug', 'contact', 'feature'].includes(mode)
    ? mode as SupportRequestCategory
    : undefined;
  const formCopy = formMode ? COPY[formMode] : undefined;
  const [subject, setSubject] = useState(formCopy?.subject || '');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const submitToken = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    const reset = () => { submitToken.current += 1; submittingRef.current = false; setSubmitting(false); setMessage(''); setSubject(formCopy?.subject || ''); };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', reset);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', reset);
    return () => { mountedRef.current = false; submitToken.current += 1; changed.remove(); expired.remove(); };
  }, [formCopy?.subject]);
  const [expandedQuestion, setExpandedQuestion] = useState<string>();
  const title = useMemo(() => formCopy?.title || (mode === 'faq' ? 'Frequently asked questions' : 'Help center'), [formCopy, mode]);

  const submit = async () => {
    if (!formMode || submittingRef.current) return;
    submittingRef.current = true;
    const generation = getAuthGeneration();
    const token = ++submitToken.current;
    const current = () => mountedRef.current && generation === getAuthGeneration() && token === submitToken.current;
    setSubmitting(true);
    try {
      await createSupportRequest({ category: formMode, message, subject });
      if (!current()) return;
      Alert.alert('Request sent', 'Your support request has been received.', [
        { text: 'Done', onPress: () => { if (current()) navigation.goBack(); } },
      ]);
    } catch (error) {
      if (current()) Alert.alert('Could not send request', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      if (current()) { submittingRef.current = false; setSubmitting(false); }
    }
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.container}>
      <ScreenHeader onBack={() => navigation.goBack()} title={title} />

      {formMode && formCopy ? (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
          <ScrollView contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
            <View style={styles.successIcon}><CheckCircle2 color={palette.onSurface} size={25} /></View>
            <Text style={styles.formTitle}>{formCopy.title}</Text>
            <Text style={styles.formSubtitle}>{formCopy.subtitle}</Text>
            <Text style={styles.inputLabel}>Subject</Text>
            <TextInput
              accessibilityLabel="Support request subject"
              maxLength={100}
              onChangeText={setSubject}
              placeholder="What do you need help with?"
              placeholderTextColor={palette.onSurfaceVariant}
              style={styles.subjectInput}
              value={subject}
            />
            <Text style={styles.inputLabel}>Details</Text>
            <TextInput
              accessibilityLabel="Support request details"
              maxLength={2000}
              multiline
              onChangeText={setMessage}
              placeholder={formMode === 'bug' ? 'Steps to reproduce, what you expected, and what happened...' : 'Write your message...'}
              placeholderTextColor={palette.onSurfaceVariant}
              style={styles.messageInput}
              textAlignVertical="top"
              value={message}
            />
            <Text style={styles.counter}>{message.length}/2000</Text>
            <TouchableOpacity
              accessibilityLabel={submitting ? 'Sending support request' : 'Send support request'}
              accessibilityRole="button"
              accessibilityState={{ busy: submitting, disabled: submitting || subject.trim().length < 3 || message.trim().length < 10 }}
              activeOpacity={0.8}
              disabled={submitting || subject.trim().length < 3 || message.trim().length < 10}
              onPress={submit}
              style={[styles.submitButton, (submitting || subject.trim().length < 3 || message.trim().length < 10) && styles.submitDisabled]}>
              <Send color="#FFFFFF" size={18} />
              <Text style={styles.submitText}>Send request</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      ) : (
        <ScrollView contentContainerStyle={styles.faqContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.faqIntro}>Quick answers to common Roundup questions.</Text>
          {FAQS.map(item => {
            const expanded = expandedQuestion === item.question;
            return (
              <TouchableOpacity
                accessibilityLabel={`${item.question}. ${expanded ? 'Collapse answer' : 'Expand answer'}`}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                activeOpacity={0.76}
                key={item.question}
                onPress={() => setExpandedQuestion(expanded ? undefined : item.question)}
                style={styles.faqCard}>
                <View style={styles.faqQuestionRow}>
                  <Text style={styles.faqQuestion}>{item.question}</Text>
                  {expanded ? <ChevronUp color={palette.onSurfaceVariant} size={19} /> : <ChevronDown color={palette.onSurfaceVariant} size={19} />}
                </View>
                {expanded ? <Text style={styles.faqAnswer}>{item.answer}</Text> : null}
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity accessibilityLabel="Contact support" accessibilityRole="button" onPress={() => navigation.push('SupportCenter', { mode: 'contact' })} style={styles.contactButton}>
            <Text style={styles.contactText}>Still need help? Contact support</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  contactButton: { alignItems: 'center', marginTop: 14, paddingVertical: 16 },
  contactText: { color: palette.primary, fontSize: 14, fontWeight: '800' },
  container: { backgroundColor: palette.background, flex: 1 },
  counter: { color: palette.onSurfaceVariant, fontSize: 11, marginTop: 5, textAlign: 'right' },
  faqAnswer: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 21, marginTop: 11, paddingRight: 18 },
  faqCard: { borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8, paddingVertical: 18 },
  faqContent: { padding: 16 },
  faqIntro: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 21, marginBottom: 16 },
  faqQuestion: { color: palette.onSurface, flex: 1, fontSize: 15, fontWeight: '700', paddingRight: 10 },
  faqQuestionRow: { alignItems: 'center', flexDirection: 'row' },
  flex: { flex: 1 },
  formContent: { padding: 20 },
  formSubtitle: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 21, marginBottom: 24, marginTop: 6 },
  formTitle: { color: palette.onSurface, fontSize: 22, fontWeight: '800', marginTop: 15 },
  inputLabel: { color: palette.onSurface, fontSize: 12, fontWeight: '800', marginBottom: 7, marginTop: 15 },
  messageInput: { backgroundColor: palette.surfaceVariant, borderColor: palette.outlineVariant, borderRadius: 16, borderWidth: 1, color: palette.onSurface, fontSize: 15, height: 170, lineHeight: 21, padding: 14 },
  subjectInput: { backgroundColor: palette.surfaceVariant, borderColor: palette.outlineVariant, borderRadius: 16, borderWidth: 1, color: palette.onSurface, fontSize: 15, height: 50, paddingHorizontal: 14 },
  submitButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 999, flexDirection: 'row', gap: 9, justifyContent: 'center', marginTop: 22, minHeight: 50 },
  submitDisabled: { opacity: 0.42 },
  submitText: { color: palette.onPrimary, fontSize: 15, fontWeight: '800' },
  successIcon: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 22, height: 44, justifyContent: 'center', width: 44 },
});
