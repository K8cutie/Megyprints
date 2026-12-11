import { act, render, screen, waitFor } from '@testing-library/react-native';
import { OrderDone } from '../src/components/checkout/OrderDone';
import { readOrderReceipt } from '../src/lib/checkout/orderReceipt';

jest.mock('../src/lib/checkout/orderReceipt', () => ({ readOrderReceipt: jest.fn() }));
jest.mock('../src/components/checkout/CheckoutMegy', () => ({
  CheckoutMegy: ({ stage }: { stage: string }) => {
    const { Text } = require('react-native');
    return <Text>{stage}</Text>;
  },
}));
const receipt = jest.mocked(readOrderReceipt);
const order = { id: 'sample-order', owner: 'sample-owner', number: 'DEMO-1', test: false, receiptError: null };

beforeEach(() => receipt.mockReset());

it('celebrates the received order and keeps manual bank confirmation explicit', async () => {
  await render(<OrderDone {...order} filesReceived />);
  expect(screen.getByText('complete')).toBeTruthy();
  expect(screen.getByText("Thank you — we're confirming your payment")).toBeTruthy();
  expect(receipt).not.toHaveBeenCalled();
});

it('waits for a reopened order’s own receipt and ignores a late result for a different order', async () => {
  let finish!: (v: Awaited<ReturnType<typeof readOrderReceipt>>) => void;
  receipt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  receipt.mockResolvedValueOnce({ id: 'another-order', received: false, missing: ['pages'] });
  const view = await render(<OrderDone {...order} filesReceived={false} />);
  expect(screen.queryByText('complete')).toBeNull();
  await view.rerender(<OrderDone {...order} id="another-order" filesReceived={false} />);
  await act(async () => { finish({ id: order.id, received: true, missing: [] }); });
  expect(screen.queryByText('complete')).toBeNull();
  receipt.mockResolvedValueOnce({ id: 'third-order', received: true, missing: [] });
  await view.rerender(<OrderDone {...order} id="third-order" filesReceived={false} />);
  await waitFor(() => expect(screen.getByText('complete')).toBeTruthy());
});

it('leaves the receipt issue visible without celebrating', async () => {
  await render(<OrderDone {...order} filesReceived receiptError="The receipt attachment could not be sent." />);
  expect(screen.queryByText('complete')).toBeNull();
  expect(screen.getByText('The receipt attachment could not be sent.')).toBeTruthy();
});
