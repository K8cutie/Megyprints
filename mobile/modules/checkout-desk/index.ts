import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import { Platform, type ViewProps } from 'react-native';

export const CheckoutDesk = Platform.OS === 'android' && requireOptionalNativeModule('MegyCheckoutDesk')
  ? requireNativeViewManager<ViewProps>('MegyCheckoutDesk')
  : null;
