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
	"github.com/tidwall/gjson"
)

func init() {
	// Set your secret key. Remember to switch to your live secret key in production.
	stripe.Key = "sk_live_REDACTED"
}

// func createPaymentIntentHandler(w http.ResponseWriter, r *http.Request) {
func handleStripe(c echo.Context) error {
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
