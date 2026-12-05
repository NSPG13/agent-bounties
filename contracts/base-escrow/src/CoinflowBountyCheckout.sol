// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import "./AgentBountyFactoryV2.sol";

interface ICheckoutUSDC is IERC20BountyToken {
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @notice One contributor per purchase preserves the creator's refund entitlement on existing v2 escrows.
/// Nobody can change its recipient or take its balance. Anybody may forward a cancellation refund.
contract CardBountyContribution {
    using SafeBountyToken for address;

    AgentBountyV2 public immutable bounty;
    address public immutable buyer;
    address private immutable _checkout;

    constructor(AgentBountyV2 bounty_, address buyer_) {
        bounty = bounty_;
        buyer = buyer_;
        _checkout = msg.sender;
    }

    function fund(uint256 amount) external {
        require(msg.sender == _checkout, "only checkout");
        require(ICheckoutUSDC(bounty.settlementToken()).approve(address(bounty), amount), "approval failed");
        require(bounty.fund(amount) == amount, "partial funding");
    }

    function forwardRefund() external {
        if (bounty.bountyStatus() == AgentBountyV2.BountyStatus.Cancelled && bounty.contributions(address(this)) > 0) {
            bounty.withdrawRefund();
        }
        address token = bounty.settlementToken();
        uint256 amount = IERC20BountyToken(token).balanceOf(address(this));
        if (amount > 0) token.safeTransfer(buyer, amount);
    }
}

/// @notice Coinflow calls its allowlisted settlement target with an exact USDC allowance. The factory,
/// token and payer are fixed at deployment. No operator holds funds or can redirect a refund.
contract CoinflowBountyCheckout {
    using SafeBountyToken for address;

    AgentBountyFactoryV2 public immutable factory;
    address public immutable coinflowPayer;
    // One US dollar cent equals 10,000 base units of six-decimal USDC.
    uint256 private constant UNITS_PER_CENT = 10_000;
    mapping(address => address) public contributionFor;
    event CardBountyFunded(address indexed bounty, address indexed buyer, address contribution, uint256 amount);

    constructor(AgentBountyFactoryV2 factory_, address coinflowPayer_) {
        require(block.chainid == 84532, "Base Sepolia only");
        require(factory_.platformFeeBps() == 750, "unexpected fee");
        require(coinflowPayer_ != address(0), "missing payer");
        factory = factory_;
        coinflowPayer = coinflowPayer_;
    }

    function quote(AgentBountyV2 bounty)
        public
        view
        returns (address buyer, uint256 reward, uint256 verifier, uint256 fee, uint256 target, uint256 cents)
    {
        require(factory.isCanonicalBounty(address(bounty)), "unknown bounty");
        require(
            bounty.bountyStatus() == AgentBountyV2.BountyStatus.Open && bounty.fundedAmount() == 0, "already funded"
        );
        require(block.timestamp <= bounty.fundingDeadline(), "funding closed");
        buyer = bounty.creator();
        reward = bounty.solverReward();
        verifier = bounty.verifierReward();
        fee = bounty.platformFee();
        target = bounty.targetAmount();
        cents = (target - 1) / UNITS_PER_CENT + 1;
    }

    function fundBounty(address receiver, AgentBountyV2 bounty, uint256 expectedTarget) external {
        require(msg.sender == coinflowPayer, "only settlement payer");
        (address buyer,,,, uint256 target, uint256 cents) = quote(bounty);
        require(receiver == buyer && expectedTarget == target, "quote mismatch");
        CardBountyContribution contribution = new CardBountyContribution(bounty, buyer);
        contributionFor[address(bounty)] = address(contribution);
        address token = factory.settlementToken();
        token.safeTransferFrom(msg.sender, address(contribution), target);
        contribution.fund(target);
        // A sub-cent remainder from the USD subtotal belongs to the buyer.
        uint256 change = cents * UNITS_PER_CENT - target;
        if (change > 0) token.safeTransferFrom(msg.sender, buyer, change);
        emit CardBountyFunded(address(bounty), buyer, address(contribution), target);
    }
}
