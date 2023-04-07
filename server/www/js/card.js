//document.addEventListener('DOMContentLoaded', async () => {
//    pb.authStore.onChange(() => {

async function createSubscription(customerId, priceId) {
    console.log('createSubscription(', '['+customerId+']', '['+priceId+'])');
    return fetch('/create-subscription', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        priceId: priceId,
        customerId: customerId,
      }),
    })
      .then(function(response) {
        return response.json();
      })
      .then(function(data) {
        window.sessionStorage.setItem('subscriptionId', data.subscriptionId);
        window.sessionStorage.setItem('clientSecret', data.clientSecret);
       // window.location.href = '/subscribe.html';
      })
      .catch(function(error) {
        console.error('Error:', error);
      });
  }
  

//old way
async function stripeIntent(email){
    console.log('stripeIntent(', '['+email+']')
    // Load the publishable key from the server. The publishable key
    // is set in your .env file.
    const {publishableKey} = await fetch('/config').then((r) => r.json());
    if (!publishableKey) {
      addMessage(
        'No publishable key returned from the server. Please check `.env` and try again'
      );
      alert('Please set your Stripe publishable API key in the .env file');
    }
  
    const stripe = Stripe(publishableKey, {
      apiVersion: '2022-11-15',
    });
  
    const elements = stripe.elements();
    //const card = elements.create('card');

    const card = elements.create('card', {
        style: {
          base: {
            fontSize: '22px', // Change the value to your desired font size
            color: '#32325d',
            '::placeholder': {
              color: '#aab7c4',
            },
          },
          invalid: {
            color: '#fa755a',
            iconColor: '#fa755a',
          },
        },
      });    
    
    card.mount('#card-element');
  
    // When the form is submitted...
    const form = document.getElementById('payment-form');
    let submitted = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
  
      // Disable double submission of the form
      if(submitted) { return; }
      submitted = true;
      form.querySelector('button').disabled = true;
  /*
      // Make a call to the server to create a new
      // payment intent and store its client_secret. 
      const {error: backendError, clientSecret} = await fetch(
        '/create-payment-intent?email='+email+'&amount=1000', //amount in cents is not used yet
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            currency: 'usd',
            paymentMethodType: 'card',
          }),
        }
      ).then((r) => r.json());
*/

      // Make a call to the server to create a new subscription
        const {error: backendError, clientSecret} = await fetch(
            '/create-subscription?email=' + email, // Remove the amount parameter
            {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                plan: 'price_1MZP55KTU4Uot7OZYlP0bFOB', // Replace with the actual plan or price ID from your Stripe Dashboard
                paymentMethodType: 'card',
            }),
            }
        ).then((r) => r.json());
  
      if (backendError) {
        addMessage(backendError.message);
  
        // reenable the form.
        submitted = false;
        form.querySelector('button').disabled = false;
        return;
      }
  
      addMessage(`Client secret returned.`);
  
      const nameInput = document.querySelector('#name');
  
      // Confirm the card payment given the clientSecret
      // from the payment intent that was just created on
      // the server.
      const {error: stripeError, paymentIntent} = await stripe.confirmCardPayment(
        clientSecret,
        {
          payment_method: {
            card: card,
            billing_details: {
              name: nameInput.value,
            },
          },
        }
      );
  
      if (stripeError) {
        addMessage(stripeError.message);
  
        // reenable the form.
        submitted = false;
        form.querySelector('button').disabled = false;
        return;
      }
  
      addMessage(`Payment ${paymentIntent.status}: ${paymentIntent.id}`);
    });    
}
  // Helper for displaying status messages.
const addMessage = (message) => {
    const messagesDiv = document.querySelector('#messages');
    messagesDiv.style.display = 'block';
    const messageWithLinks = addDashboardLinks(message);
    messagesDiv.innerHTML += `> ${messageWithLinks}<br>`;
    console.log(`Debug: ${message}`);
};
// Adds links for known Stripe objects to the Stripe dashboard.
const addDashboardLinks = (message) => {
    const piDashboardBase = 'https://dashboard.stripe.com/test/payments';
    return message.replace(
      /(pi_(\S*)\b)/g,
      `<a href="${piDashboardBase}/$1" target="_blank">$1</a>`
    );
};