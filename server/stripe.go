package main

import (
	"encoding/json"
	"fmt"
	"io/ioutil"
	"net/http"

	"github.com/labstack/echo/v5"
	"github.com/stripe/stripe-go/v74"
	"github.com/stripe/stripe-go/v74/paymentintent"
	"github.com/stripe/stripe-go/v74/webhook"
)

func init() {
	// Set your secret key. Remember to switch to your live secret key in production.
	stripe.Key = "sk_live_REDACTED"
}

// func createPaymentIntentHandler(w http.ResponseWriter, r *http.Request) {
func handleStripe(c echo.Context) error {
	w := c.Response().Writer
	//r:=c.Request()
	params := &stripe.PaymentIntentParams{
		Amount:   stripe.Int64(1000), // Amount in cents
		Currency: stripe.String(string(stripe.CurrencyUSD)),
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
func handleGetStripePubKey(c echo.Context) error {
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
func handleWebhook(c echo.Context) error {
	w := c.Response().Writer
	r := c.Request()
	// Set your webhook secret. Replace with your own secret key.
	const webhookSecret = "whsec_REDACTED"

	// Read the request body
	body, err := ioutil.ReadAll(r.Body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return err
	}

	// Verify the webhook signature
	event, err := webhook.ConstructEvent(body, r.Header.Get("Stripe-Signature"), webhookSecret)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return err
	}

	// Process the webhook event
	switch event.Type {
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

	default:
		fmt.Printf("Unhandled event type: %s\n", event.Type)
	}

	w.WriteHeader(http.StatusOK)
	return err
}
