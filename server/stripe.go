package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/ioutil"
	"log"
	"net/http"
	"os"

	"github.com/labstack/echo/v5"
	"github.com/stripe/stripe-go/v74"
	"github.com/stripe/stripe-go/v74/customer"
	"github.com/stripe/stripe-go/v74/paymentintent"
	"github.com/stripe/stripe-go/v74/price"
	"github.com/stripe/stripe-go/v74/subscription"
	"github.com/stripe/stripe-go/v74/webhook"
	"github.com/tidwall/gjson"
)

func init() {
	// Set your secret key. Remember to switch to your live secret key in production.
	stripe.Key = "sk_live_REDACTED"
}

/*
	func handleIntentHandler(c echo.Context) error {
		w := c.Response().Writer
		//read the url parameters
		email := c.QueryParam("email")
		//plan := c.QueryParam("plan")
		params := &stripe.PaymentIntentParams{
			Amount:       stripe.Int64(100), // Amount in cents (100 = $1.00)
			Currency:     stripe.String(string(stripe.CurrencyUSD)),
			ReceiptEmail: stripe.String(email),
		}

		// Create the PaymentIntent
		intent, err := paymentintent.New(params)
		if err != nil {
			return err //http.Error(w, err.Error(), http.StatusInternalServerError)
		}

		// Send the client_secret back to the client
		responseData := map[string]string{
			"clientSecret": intent.ClientSecret,
		}
		responseJSON, _ := json.Marshal(responseData)
		w.Header().Set("Content-Type", "application/json")
		w.Write(responseJSON)
		return err
	}
*/
/*
func handleConfig(c echo.Context) error {
	w := c.Response().Writer
	// Send the client_secret back to the client
	responseData := map[string]string{
		"publishableKey": "pk_live_51MKZdMKTU4Uot7OZlULdOr6Mhx5nsgTT2YYzaqLGlNd6zFBiAqOJRUqxrEOU4O0ljkz49vKgBsfhZxpIjh6tWikn00qjl9I5Py",
	}
	responseJSON, _ := json.Marshal(responseData)
	w.Header().Set("Content-Type", "application/json")
	_, err := w.Write(responseJSON)
	return err
}
*/
func handleConfig(c echo.Context) error {
	w := c.Response().Writer
	r := c.Request()
	if r.Method != "GET" {
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return errors.New("Method not allowed")
	}

	params := &stripe.PriceListParams{
		LookupKeys: stripe.StringSlice([]string{"sample_basic", "sample_premium"}),
	}

	prices := make([]*stripe.Price, 0)

	i := price.List(params)
	for i.Next() {
		prices = append(prices, i.Price())
	}

	writeJSON(w, struct {
		PublishableKey string          `json:"publishableKey"`
		Prices         []*stripe.Price `json:"prices"`
	}{
		PublishableKey: "pk_live_51MKZdMKTU4Uot7OZlULdOr6Mhx5nsgTT2YYzaqLGlNd6zFBiAqOJRUqxrEOU4O0ljkz49vKgBsfhZxpIjh6tWikn00qjl9I5Py",
		Prices:         prices,
	}, nil)
	return nil
}

func handleWebhook(c echo.Context) error {
	w := c.Response().Writer
	r := c.Request()
	fmt.Printf("Stripe-Signature=%v\n", r.Header.Get("Stripe-Signature"))
	// Set your webhook secret. Replace with your own secret key.
	const webhookSecret = "whsec_REDACTED"

	// Read the request body
	body, err := ioutil.ReadAll(r.Body)
	if err != nil {
		fmt.Printf("Error1: %v\n", err)
		http.Error(w, err.Error(), http.StatusBadRequest)
		return err
	}
	// Verify the webhook signature
	event, err := webhook.ConstructEvent(body, r.Header.Get("Stripe-Signature"), webhookSecret)
	if err != nil {
		fmt.Printf("Error2: %v\n", err)
		http.Error(w, err.Error(), http.StatusBadRequest)
		return err
	}
	fmt.Printf("event=%v\n", event)
	// Process the webhook event
	switch event.Type {
	case "charge.succeeded":
		// Payment is successful and the subscription is created.
		email := gjson.Get(string(body), "data.object.receipt_email")
		println("charge.succeeded email=", email.String())
		updateCustomer(email.String())

	case "invoice.payment_succeeded":
		var invoice stripe.Invoice
		err := json.Unmarshal(event.Data.Raw, &invoice)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing webhook JSON: %v\n", err)
			w.WriteHeader(http.StatusBadRequest)
			return err
		}

		pi, _ := paymentintent.Get(
			invoice.PaymentIntent.ID,
			nil,
		)

		params := &stripe.SubscriptionParams{
			DefaultPaymentMethod: stripe.String(pi.PaymentMethod.ID),
		}
		subscription.Update(invoice.Subscription.ID, params)
		fmt.Println("Default payment method set for subscription: ", pi.PaymentMethod)

	case "checkout.session.completed":
		// Payment is successful and the subscription is created.
		// You should provision the subscription and save the customer ID to your database.
		//updateCustomer(email)
		println("checkout.session.completed")
	case "invoice.paid":
		// Continue to provision the subscription as payments continue to be made.
		// Store the status in your database and check when a user accesses your service.
		// This approach helps you avoid hitting rate limits.
		//updateCustomer(event.Data.Object["customer_details"].(map[string]interface{})["email"].(string))
		println("invoice.paid")
	case "invoice.payment_failed":
		// The payment failed or the customer does not have a valid payment method.
		// The subscription becomes past_due. Notify your customer and send them to the
		// customer portal to update their payment information.
		println("invoice.payment_failed")

		/*
			case "invoice.payment_succeeded":
				var paymentIntent stripe.PaymentIntent
				err := json.Unmarshal(event.Data.Raw, &paymentIntent)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return err
				}
				fmt.Printf("invoice payment %s succeeded\n", paymentIntent.ID)
			case "invoice.payment_succeeded":
				var invoice stripe.Invoice
				err := json.Unmarshal(event.Data.Raw, &invoice)
				if err != nil {
					http.Error(w, err.Error(), http.StatusBadRequest)
					return
				}

				// Register the successful payment in your database
				fmt.Printf("Payment succeeded for invoice %s\n", invoice.ID)
				// Add your custom logic to update your database here

			case "payment_intent.succeeded":
				var paymentIntent stripe.PaymentIntent
				err := json.Unmarshal(event.Data.Raw, &paymentIntent)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return err
				}
				fmt.Printf("PaymentIntent %s succeeded\n", paymentIntent.ID)

			case "payment_intent.payment_failed":
				var paymentIntent stripe.PaymentIntent
				err := json.Unmarshal(event.Data.Raw, &paymentIntent)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return err
				}
				fmt.Printf("PaymentIntent %s failed\n", paymentIntent.ID)

			// Add more event types to handle other webhook events
		*/
	default:
		fmt.Printf("Unhandled event type: %s\n", event.Type)
	}

	w.WriteHeader(http.StatusOK)
	return err
}

// update the customer plan in the pb database
func updateCustomer(email string) error {
	db := pb.DB()
	//	email := "dougwatson@protonmail.com"
	q := db.NewQuery("UPDATE users SET payday=datetime(), plan='Pro' WHERE email='" + email + "'")

	result, err := q.Execute()
	if err != nil {
		return err
	}

	i, err := result.RowsAffected()
	if err != nil {
		return err
	}
	output := fmt.Sprintf("Rows affected: %d", i)
	fmt.Println("output=", output)
	//return c.JSON(http.StatusOK, echo.Map{
	//	"message": output,
	//})
	return err
}

//////////////////////////////////////////////////////////////////////////////////////////////
//subscriptions
/*
func handleCreateCustomer(c echo.Context) error {
	w := c.Response().Writer
	r := c.Request()

	if r.Method != "POST" {
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return fmt.Errorf(http.StatusText(http.StatusMethodNotAllowed))
	}
	var req struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, nil, err)
		log.Printf("json.NewDecoder.Decode: %v", err)
		return err
	}

	createStripeCustomer(cust.Email)

	// You should store the ID of the customer in your database alongside your
	// users. This sample uses cookies to simulate auth.
	http.SetCookie(w, &http.Cookie{
		Name:  "customer",
		Value: cust.ID,
	})

	writeJSON(w, struct {
		Customer *stripe.Customer `json:"customer"`
	}{
		Customer: cust,
	}, nil)
	return nil
}
*/
func createStripeCustomer(email string, referral string) (id string, err error) {
	params := &stripe.CustomerParams{
		Email: stripe.String(email),
	}
	params.AddMetadata("referral", referral)

	reply, err := customer.New(params) //just setting up the customer with email
	if err == nil {
		fmt.Printf("customer created: %+v\n", reply)
	}
	return reply.ID, err
}
func handleCreateSubscription(c echo.Context) error {
	w := c.Response().Writer
	r := c.Request()
	if r.Method != "POST" {
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return fmt.Errorf(http.StatusText(http.StatusMethodNotAllowed))
	}

	var req struct {
		PriceID    string `json:"priceId"`
		CustomerID string `json:"customerId"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, nil, err)
		log.Printf("json.NewDecoder.Decode: %v", err)
		return err
	}
	fmt.Printf("handleCreateSubscription body=%+v\n\n", r.Body)

	fmt.Printf("handleCreateSubscription req=%+v\n\n", req)

	//cookie, _ := r.Cookie("customer")
	//customerID := cookie.Value

	// Automatically save the payment method to the subscription
	// when the first payment is successful.
	paymentSettings := &stripe.SubscriptionPaymentSettingsParams{
		SaveDefaultPaymentMethod: stripe.String("on_subscription"),
	}

	// Create the subscription. Note we're expanding the Subscription's
	// latest invoice and that invoice's payment_intent
	// so we can pass it to the front end to confirm the payment
	subscriptionParams := &stripe.SubscriptionParams{
		Customer: stripe.String(req.CustomerID),
		Items: []*stripe.SubscriptionItemsParams{
			{
				Price: stripe.String(req.PriceID),
			},
		},
		PaymentSettings: paymentSettings,
		PaymentBehavior: stripe.String("default_incomplete"),
	}
	subscriptionParams.AddExpand("latest_invoice.payment_intent")
	s, err := subscription.New(subscriptionParams)

	if err != nil {
		writeJSON(w, nil, err)
		log.Printf("subscription.New: %v", err)
		return err
	}

	writeJSON(w, struct {
		SubscriptionID string `json:"subscriptionId"`
		ClientSecret   string `json:"clientSecret"`
	}{
		SubscriptionID: s.ID,
		ClientSecret:   s.LatestInvoice.PaymentIntent.ClientSecret,
	}, nil)
	return nil
}

type errResp struct {
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

func writeJSON(w http.ResponseWriter, v interface{}, err error) {
	var respVal interface{}
	if err != nil {
		msg := err.Error()
		var serr *stripe.Error
		if errors.As(err, &serr) {
			msg = serr.Msg
		}
		w.WriteHeader(http.StatusBadRequest)
		var e errResp
		e.Error.Message = msg
		respVal = e
	} else {
		respVal = v
	}

	var buf bytes.Buffer
	if err := json.NewEncoder(&buf).Encode(respVal); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		log.Printf("json.NewEncoder.Encode: %v", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if _, err := io.Copy(w, &buf); err != nil {
		log.Printf("io.Copy: %v", err)
		return
	}
}
