/**
 * The appraiser picker of a body-shop ticket on the phone.
 * Before the person types, the recently used appraisers come first. The text
 * then searches the full list by name or by phone. A new appraiser is added
 * here, so the worker does not leave the ticket.
 */

import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  AppraiserField, appraiserByPhone, BLANK_APPRAISER, invalidAppraiserFields, pickerAppraisers, recentAppraisers,
  type Appraiser, type AppraiserInput, type AppraiserUse,
} from '@garage/shared';
import { KEYBOARD_BEHAVIOR } from '../../../lib/keyboard';
import { C, s } from '../../../lib/theme';
import { Button, CreateRow, Field, Sheet } from '../../ui';
import type { TicketAppraiser } from './useTicketAppraiser';

/**
 * The text key of the error of each field.
 * The keys are written in full, so the translation key test finds them.
 */
const ERROR_KEYS: Record<AppraiserField, string> = {
  [AppraiserField.Name]: 'appraisers.errors.name',
  [AppraiserField.Phone]: 'appraisers.errors.phone',
  [AppraiserField.Email]: 'appraisers.errors.email',
};

/** A text that is a phone starts the new form in the phone field, and any other text in the name field. */
function startOfNewAppraiser(typed: string): AppraiserInput {
  const text: string = typed.trim();
  if (/^[0-9+\-\s]+$/.test(text)) {
    return { ...BLANK_APPRAISER, phone: text };
  }

  return { ...BLANK_APPRAISER, name: text };
}

export function AppraiserPickerSheet({
  visible,
  appraiser: store,
  onPick,
  onClose,
}: {
  visible: boolean;
  appraiser: TicketAppraiser;
  onPick: (appraiser: Appraiser) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState<string>('');
  const [draft, setDraft] = useState<AppraiserInput | null>(null);
  const [invalid, setInvalid] = useState<AppraiserField[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const shown: Appraiser[] = useMemo(
    (): Appraiser[] => pickerAppraisers(store.appraisers, store.uses, query),
    [store.appraisers, store.uses, query],
  );
  /** The first rows are the recently used appraisers only while there is no text. */
  const recentCount: number = useMemo(
    (): number => (query.trim() === '' ? recentAppraisers(store.appraisers, store.uses).length : 0),
    [store.appraisers, store.uses, query],
  );

  /** One phone is one appraiser. The form offers the appraiser that has the phone already. */
  const existing: Appraiser | undefined = draft === null ? undefined : appraiserByPhone(store.appraisers, draft.phone);

  const close = (): void => {
    setQuery('');
    setDraft(null);
    setInvalid([]);
    onClose();
  };

  const pick = (appraiser: Appraiser): void => {
    setQuery('');
    setDraft(null);
    setInvalid([]);
    onPick(appraiser);
  };

  const pickExisting = async (appraiser: Appraiser): Promise<void> => {
    /** An appraiser that was switched off comes back when a person selects the appraiser again. */
    if (!appraiser.isActive && !(await store.activate(appraiser))) {
      return;
    }
    pick({ ...appraiser, isActive: true });
  };

  const saveNew = async (): Promise<void> => {
    if (draft === null || existing !== undefined) {
      return;
    }

    const missing: AppraiserField[] = invalidAppraiserFields(draft);
    setInvalid(missing);
    if (missing.length > 0) {
      return;
    }

    setIsSaving(true);
    const created: Appraiser | null = await store.add(draft);
    setIsSaving(false);
    if (created !== null) {
      pick(created);
    }
  };

  const errorText = (field: AppraiserField): React.ReactNode =>
    invalid.includes(field) ? <Text style={[s.dim, { color: C.danger, marginTop: 4 }]}>{t(ERROR_KEYS[field])}</Text> : null;

  const setField = (key: keyof AppraiserInput) => (value: string): void => {
    setDraft((current: AppraiserInput | null): AppraiserInput | null => (current === null ? current : { ...current, [key]: value }));
  };

  return (
    <Sheet
      visible={visible}
      onClose={close}
      title={t(draft === null ? 'appraisers.picker.title' : 'appraisers.picker.addNew')}
    >
      {draft === null ? (
        <>
          <View style={{ padding: 12 }}>
            <TextInput
              style={s.input}
              value={query}
              onChangeText={setQuery}
              placeholder={t('appraisers.searchPlaceholder')}
              placeholderTextColor={C.dim}
              autoCorrect={false}
            />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, padding: 12, paddingTop: 0 }}>
            {shown.map((appraiser: Appraiser, index: number) => (
              <View key={appraiser.id} style={{ gap: 8 }}>
                {recentCount > 0 && index === 0 ? <Text style={s.label}>{t('appraisers.picker.recent')}</Text> : null}
                {recentCount > 0 && index === recentCount ? <Text style={s.label}>{t('appraisers.picker.all')}</Text> : null}
                <Pressable style={s.card} onPress={(): void => pick(appraiser)} accessibilityRole="button">
                  <Text style={s.h2}>{appraiser.name}</Text>
                  <Text style={s.dim}>{appraiser.phone}</Text>
                  {appraiser.insuranceCompany !== null ? <Text style={s.dim}>{appraiser.insuranceCompany}</Text> : null}
                </Pressable>
              </View>
            ))}

            {shown.length === 0 && !store.isLoading ? (
              <Text style={[s.dim, { paddingVertical: 16, textAlign: 'center' }]}>
                {t(query.trim() === '' ? 'appraisers.picker.emptyList' : 'appraisers.noMatch')}
              </Text>
            ) : null}

            <CreateRow
              label={t('appraisers.picker.addNew')}
              onPress={(): void => {
                setInvalid([]);
                setDraft(startOfNewAppraiser(query));
              }}
            />
          </ScrollView>
        </>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={KEYBOARD_BEHAVIOR}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, padding: 12 }}>
            <View style={[s.card, { gap: 10 }]}>
              <Field label={t('appraisers.fields.name')}>
                <TextInput style={s.input} value={draft.name} onChangeText={setField('name')} autoFocus />
                {errorText(AppraiserField.Name)}
              </Field>
              <Field label={t('appraisers.fields.phone')}>
                <TextInput
                  style={s.input}
                  value={draft.phone}
                  onChangeText={setField('phone')}
                  keyboardType="phone-pad"
                />
                {errorText(AppraiserField.Phone)}
              </Field>
              <Field label={t('appraisers.fields.emailOptional')}>
                <TextInput
                  style={s.input}
                  value={draft.email}
                  onChangeText={setField('email')}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {errorText(AppraiserField.Email)}
              </Field>
            </View>

            {existing !== undefined ? (
              <View style={[s.card, { gap: 10, backgroundColor: C.tint }]}>
                <Text style={s.body}>{t('appraisers.picker.existing', { name: existing.name })}</Text>
                <Button
                  label={t('appraisers.picker.chooseExisting', { name: existing.name })}
                  onPress={(): void => { void pickExisting(existing); }}
                />
              </View>
            ) : null}

            <View style={[s.row, { gap: 10 }]}>
              <Button
                label={t('appraisers.picker.saveAndChoose')}
                onPress={(): void => { void saveNew(); }}
                busy={isSaving}
                disabled={existing !== undefined}
                style={{ flex: 1 }}
              />
              <Button label={t('common.cancel')} onPress={(): void => setDraft(null)} variant="outline" />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </Sheet>
  );
}
