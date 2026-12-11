import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { trackOf } from '@web/lib/orderTracker';
import * as EV from '../../lib/events/eventDeal';
import { readOrderReceipt } from '../../lib/checkout/orderReceipt';
import { allSentBody, allSentTitle } from '../../lib/checkout/unsentOrders';
import { colors, space } from '../../lib/theme';
import { Button } from '../Button';
import { CheckoutMegy } from './CheckoutMegy';

/** The end of checkout, in the website's words (its tracking step's
 *  headline): a tester order placed, or a payment sent for the shop to
 *  confirm. */
export function OrderDone({ id, owner, number, test, receiptError, booking, allSent, filesReceived }: { id: string; owner: string | null; filesReceived: boolean; number: string; test: boolean; receiptError: string | null; booking?: string; allSent?: boolean }) {
  const [receivedId, setReceivedId] = useState<string | null>(null);
  useEffect(() => {
    if (filesReceived || !owner || receiptError) return;
    let current = true;
    readOrderReceipt(id, owner).then(receipt => {
      if (current && receipt.received) setReceivedId(id);
    }).catch(() => {});
    return () => { current = false; };
  }, [filesReceived, id, owner, receiptError]);
  // An event album its booking paid for: the order is paid (the website's tracking headline for it).
  const title = allSent ? allSentTitle : booking ? trackOf({ status: 'paid' }).headline : test ? 'Test order placed' : "Thank you — we're confirming your payment";
  return (
    <ScrollView contentContainerStyle={styles.page} testID="order-done">
      {!receiptError && (filesReceived || receivedId === id) && <CheckoutMegy stage="complete" />}
      <Text style={[styles.h1, styles.center]}>{title}</Text>
      <Text style={[styles.strong, styles.center]} testID="order-done-number">Order {number}</Text>
      {allSent
        ? <Text style={[styles.small, styles.center]} testID="order-all-sent">{allSentBody(number)}</Text>
        : booking
        ? <Text style={[styles.small, styles.center]} testID="order-paid-by-booking">{EV.paidByBooking(booking)}</Text>
        : test
          ? <Text style={[styles.small, styles.center]}>Thank you for testing Megy Prints!</Text>
          : <Text style={[styles.small, styles.center]}>We confirm transfers in our bank app during business hours, then print. Nothing is charged automatically.</Text>}
      {!!receiptError && <Text style={styles.error}>{receiptError}</Text>}
      <Button label="Done" onPress={() => { if (router.canDismiss?.()) router.dismissAll(); else router.replace('/'); }} testID="order-done-close" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  page: { padding: space.md, gap: space.md, paddingBottom: space.xl * 2, backgroundColor: colors.background },
  h1: { fontSize: 28, fontWeight: '800', color: colors.text },
  strong: { fontSize: 16, fontWeight: '700', color: colors.text },
  small: { fontSize: 14, lineHeight: 20, color: colors.muted },
  error: { fontSize: 15, color: colors.bad, textAlign: 'center' },
});
