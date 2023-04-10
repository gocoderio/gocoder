in stripe, how can I use metadata `referral` value from /post/v1/customers to pay a referral fee to an affiliate on a monthly subscription?
To pay a referral fee to an affiliate on a monthly subscription using Stripe, you'll need to follow these steps:

Add the referral metadata to the customer when creating a subscription:
When creating a new customer and a subscription, you can add the referral metadata to the customer object:
javascript
Copy code
const customer = await stripe.customers.create({
  email: 'customer@example.com',
  description: 'Example customer',
  metadata: {
    referral: 'affiliate_id'
  }
});

const subscription = await stripe.subscriptions.create({
  customer: customer.id,
  items: [
    {price: 'price_id'}
  ],
});
Listen for the invoice.paid event using Stripe Webhooks:
To pay the referral fee, you'll need to create a webhook endpoint to listen for the invoice.paid event, which is triggered every time a subscription invoice is paid.
Calculate the referral fee and make a transfer:
When you receive an invoice.paid event, you can retrieve the invoice and customer information. If the customer has referral metadata, you can calculate the referral fee based on your agreement with the affiliate.
Here's a simple example using Stripe's Node.js library:

javascript
Copy code
app.post('/webhook', bodyParser.raw({type: 'application/json'}), async (req, res) => {
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], endpointSecret);
  } catch (err) {
    res.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  if (event.type === 'invoice.paid') {
    const invoice = event.data.object;
    const customer = await stripe.customers.retrieve(invoice.customer);

    if (customer.metadata.referral) {
      const affiliate_id = customer.metadata.referral;
      const referral_fee = calculateReferralFee(invoice.total); // Implement your logic for calculating the referral fee

      // Transfer the referral fee to the affiliate's Stripe account
      await stripe.transfers.create({
        amount: referral_fee,
        currency: 'usd',
        destination: affiliate_id,
        transfer_group: invoice.id,
      });
    }
  }

  res.status(200).send('Success');
});
Replace calculateReferralFee with your custom logic for determining the referral fee based on the invoice total.

Ensure that the affiliate has a connected Stripe account, and use their Stripe account ID as the destination for the transfer. You can create a connected account using Stripe Connect: https://stripe.com/docs/connect/quickstart

Keep in mind that you should have proper error handling and edge-case management in your production implementation.
