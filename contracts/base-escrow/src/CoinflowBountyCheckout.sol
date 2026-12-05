// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import "./OpenCompetitionBountyFactoryV2Beta3.sol";
import "./AgentBountyFactoryV2.sol";
import "./CompetitionTeamEntry.sol";

interface ICheckoutUSDC is IERC20BountyToken {
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @notice One immutable fee reserve and cancellation refund entitlement per card order.
contract CardBountyContribution {
    using SafeBountyToken for address;
    OpenCompetitionBountyV2Beta3 public immutable bounty;
    address public immutable buyer;
    address public immutable feeRecipient;
    uint256 public immutable fee;
    bool public feeReleased;
    address private immutable checkout;

    constructor(OpenCompetitionBountyV2Beta3 bounty_, address feeRecipient_, uint256 fee_) {
        bounty = bounty_;
        buyer = bounty_.creator();
        feeRecipient = feeRecipient_;
        fee = fee_;
        checkout = msg.sender;
    }

    function fund(uint256 principal, bytes32 riskHash) external {
        require(msg.sender == checkout, "only checkout");
        require(ICheckoutUSDC(bounty.settlementToken()).approve(address(bounty), principal), "approval failed");
        require(bounty.fund(principal, riskHash) == principal, "partial funding");
    }

    /// Permissionless. Only verified settlement earns the fee. Cancellation returns the fee reserve
    /// and any refundable competition principal to the buyer, even if a third party withdrew it first.
    function reconcile() external {
        address token = bounty.settlementToken();
        OpenCompetitionBountyV2Beta3.CompetitionStatus state = bounty.competitionStatus();
        if (state == OpenCompetitionBountyV2Beta3.CompetitionStatus.Settled) {
            if (!feeReleased) {
                feeReleased = true;
                token.safeTransfer(feeRecipient, fee);
            }
        } else {
            require(state == OpenCompetitionBountyV2Beta3.CompetitionStatus.Cancelled, "competition pending");
            if (bounty.contributions(address(this)) != 0) bounty.withdrawRefundFor(address(this));
            uint256 remaining = IERC20BountyToken(token).balanceOf(address(this));
            if (remaining != 0) token.safeTransfer(buyer, remaining);
        }
    }
}

/// @notice Base Sepolia card settlement into canonical open competitions. The creator and rules
/// are fixed before funding. The provider never chooses the winning solo or team address.
contract CoinflowBountyCheckout {
    using SafeBountyToken for address;
    uint256 private constant UNITS_PER_CENT = 10_000;
    OpenCompetitionBountyFactoryV2Beta3 public immutable factory;
    AgentBountyFactoryV2 public immutable feeSchedule;
    address public immutable coinflowPayer;
    mapping(address => address) public contributionFor;
    event CardBountyFunded(
        address indexed bounty, address indexed buyer, address contribution, uint256 principal, uint256 fee
    );
    event TeamCreated(address indexed competition, address indexed team);

    constructor(
        OpenCompetitionBountyFactoryV2Beta3 factory_,
        AgentBountyFactoryV2 feeSchedule_,
        address coinflowPayer_
    ) {
        require(block.chainid == 84532, "Base Sepolia only");
        require(
            factory_.settlementToken() == factory_.BASE_SEPOLIA_USDC()
                && feeSchedule_.settlementToken() == factory_.settlementToken(),
            "unexpected token"
        );
        require(feeSchedule_.platformFeeBps() == 750, "unexpected fee");
        require(coinflowPayer_ != address(0), "missing payer");
        factory = factory_;
        feeSchedule = feeSchedule_;
        coinflowPayer = coinflowPayer_;
    }

    function quote(OpenCompetitionBountyV2Beta3 bounty)
        public
        view
        returns (address buyer, uint256 reward, uint256 verifier, uint256 fee, uint256 target, uint256 cents)
    {
        require(factory.isCanonicalCompetition(address(bounty)), "unknown competition");
        require(
            bounty.competitionStatus() == OpenCompetitionBountyV2Beta3.CompetitionStatus.Funding
                && bounty.fundedAmount() == 0,
            "already funded"
        );
        require(block.timestamp <= bounty.fundingDeadline(), "funding closed");
        buyer = bounty.creator();
        reward = bounty.solverReward();
        verifier = bounty.keeperReward();
        (fee, target) = feeSchedule.quote(reward, verifier);
        cents = (target - 1) / UNITS_PER_CENT + 1;
    }

    function fundBounty(
        address receiver,
        OpenCompetitionBountyV2Beta3 bounty,
        uint256 expectedTarget,
        bytes32 acknowledgedRiskHash
    ) external {
        require(msg.sender == coinflowPayer, "only settlement payer");
        (address buyer,,, uint256 fee, uint256 target, uint256 cents) = quote(bounty);
        require(receiver == buyer && expectedTarget == target, "quote mismatch");
        CardBountyContribution contribution =
            new CardBountyContribution(bounty, feeSchedule.platformFeeRecipient(), fee);
        contributionFor[address(bounty)] = address(contribution);
        address token = factory.settlementToken();
        token.safeTransferFrom(msg.sender, address(contribution), target);
        contribution.fund(target - fee, acknowledgedRiskHash);
        uint256 change = cents * UNITS_PER_CENT - target;
        if (change > 0) token.safeTransferFrom(msg.sender, buyer, change);
        emit CardBountyFunded(address(bounty), buyer, address(contribution), target - fee, fee);
    }

    function createTeam(OpenCompetitionBountyV2Beta3 bounty, address[] calldata recipients, uint256[] calldata amounts)
        external
        returns (address team)
    {
        require(factory.isCanonicalCompetition(address(bounty)), "unknown competition");
        OpenCompetitionBountyV2Beta3.CompetitionStatus state = bounty.competitionStatus();
        require(
            (state == OpenCompetitionBountyV2Beta3.CompetitionStatus.Funding
                    && block.timestamp <= bounty.fundingDeadline())
                || (state == OpenCompetitionBountyV2Beta3.CompetitionStatus.Active
                    && block.timestamp <= bounty.proofDeadline()),
            "entries closed"
        );
        team = address(new CompetitionTeamEntry(bounty, recipients, amounts));
        emit TeamCreated(address(bounty), team);
    }
}
